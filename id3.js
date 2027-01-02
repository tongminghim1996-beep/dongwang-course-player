(function (global) {
  'use strict';

  const MAX_TAG_BYTES = 16 * 1024 * 1024; // 16 MB safety ceiling for metadata reads
  const COURSE_META_KEY = 'DONGWANG_COURSE_V1';

  function readSynchsafe(bytes, offset) {
    return (
      ((bytes[offset] & 0x7f) << 21) |
      ((bytes[offset + 1] & 0x7f) << 14) |
      ((bytes[offset + 2] & 0x7f) << 7) |
      (bytes[offset + 3] & 0x7f)
    );
  }

  function readUint32BE(bytes, offset) {
    return (
      ((bytes[offset] << 24) >>> 0) +
      ((bytes[offset + 1] << 16) >>> 0) +
      ((bytes[offset + 2] << 8) >>> 0) +
      bytes[offset + 3]
    );
  }

  function readAscii(bytes, start, end) {
    let out = '';
    for (let i = start; i < end && i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  }

  function isValidFrameId(bytes, offset) {
    for (let i = 0; i < 4; i++) {
      const c = bytes[offset + i];
      if (!((c >= 48 && c <= 57) || (c >= 65 && c <= 90))) return false;
    }
    return true;
  }

  function deunsync(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length; i++) {
      out.push(bytes[i]);
      if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
        i++;
      }
    }
    return new Uint8Array(out);
  }

  function splitTerminated(encoding, bytes, start) {
    if (encoding === 0 || encoding === 3) {
      for (let i = start; i < bytes.length; i++) {
        if (bytes[i] === 0) {
          return [bytes.subarray(start, i), bytes.subarray(i + 1)];
        }
      }
      return [bytes.subarray(start), bytes.subarray(bytes.length)];
    }
    // 2-byte aligned null scan for UTF-16 (enc 1 or 2)
    for (let i = start; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) {
        return [bytes.subarray(start, i), bytes.subarray(i + 2)];
      }
    }
    return [bytes.subarray(start), bytes.subarray(bytes.length)];
  }

  function decodeString(encoding, raw) {
    if (!raw || raw.length === 0) return '';
    let label = 'utf-8';
    let view = raw;
    if (encoding === 0) {
      label = 'windows-1252';
    } else if (encoding === 1) {
      if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
        label = 'utf-16be';
        view = raw.subarray(2);
      } else if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
        label = 'utf-16le';
        view = raw.subarray(2);
      } else {
        label = 'utf-16le';
      }
    } else if (encoding === 2) {
      label = 'utf-16be';
    } else if (encoding === 3) {
      label = 'utf-8';
    }
    try {
      return new TextDecoder(label).decode(view).replace(/\0+$/, '');
    } catch {
      return new TextDecoder('utf-8').decode(view).replace(/\0+$/, '');
    }
  }

  function parseUSLT(payload) {
    if (payload.length < 5) return null;
    const encoding = payload[0];
    const lang = readAscii(payload, 1, 4);
    const parts = splitTerminated(encoding, payload, 4);
    return {
      lang: lang,
      desc: decodeString(encoding, parts[0]),
      text: decodeString(encoding, parts[1]),
    };
  }

  function parseTXXX(payload) {
    if (payload.length < 2) return null;
    const encoding = payload[0];
    const parts = splitTerminated(encoding, payload, 1);
    return {
      desc: decodeString(encoding, parts[0]),
      value: decodeString(encoding, parts[1]),
    };
  }

  function parseCHAP(payload, version) {
    let nul = -1;
    for (let i = 0; i < payload.length; i++) {
      if (payload[i] === 0) {
        nul = i;
        break;
      }
    }
    if (nul === -1 || nul + 17 > payload.length) return null;
    const id = readAscii(payload, 0, nul);
    const startMs = readUint32BE(payload, nul + 1);
    const endMs = readUint32BE(payload, nul + 5);
    let title = '';

    let pos = nul + 17;
    while (pos + 10 <= payload.length) {
      if (!isValidFrameId(payload, pos)) break;
      const sfid = readAscii(payload, pos, pos + 4);
      const sfsize = version === 4 ? readSynchsafe(payload, pos + 4) : readUint32BE(payload, pos + 4);
      if (sfsize <= 0 || pos + 10 + sfsize > payload.length) break;
      const spayload = payload.subarray(pos + 10, pos + 10 + sfsize);
      if (sfid === 'TIT2' && spayload.length > 0) {
        title = decodeString(spayload[0], spayload.subarray(1));
      }
      pos += 10 + sfsize;
    }

    return { id: id, startMs: startMs, endMs: endMs, title: title };
  }

  function parseCTOC(payload) {
    let nul = -1;
    for (let i = 0; i < payload.length; i++) {
      if (payload[i] === 0) {
        nul = i;
        break;
      }
    }
    if (nul === -1 || nul + 3 > payload.length) return null;
    const id = readAscii(payload, 0, nul);
    const flags = payload[nul + 1];
    const count = payload[nul + 2];
    const children = [];
    let pos = nul + 3;
    for (let i = 0; i < count && pos < payload.length; i++) {
      let end = pos;
      while (end < payload.length && payload[end] !== 0) end++;
      children.push(readAscii(payload, pos, end));
      pos = end + 1;
    }
    return { id: id, flags: flags, children: children };
  }

  /**
   * Parse ID3v2.3 / ID3v2.4 metadata by slicing only the tag header and frames
   * from a Blob/File (avoids loading large MP3 audio bodies into memory).
   */
  async function parseFile(file) {
    const empty = {
      hasTag: false,
      version: null,
      tagSize: 0,
      title: '',
      transcript: '',
      courseMeta: null,
      chapters: [],
    };
    if (!file || file.size < 10) return empty;

    const headBuf = await file.slice(0, 10).arrayBuffer();
    const head = new Uint8Array(headBuf);
    if (readAscii(head, 0, 3) !== 'ID3') return empty;

    const version = head[3];
    const flags = head[5];
    if (version !== 3 && version !== 4) {
      return Object.assign({}, empty, { hasTag: true, version: version });
    }

    // Validate synchsafe bytes (MSB must be 0)
    if ((head[6] | head[7] | head[8] | head[9]) & 0x80) return empty;
    const declaredSize = readSynchsafe(head, 6);
    if (declaredSize <= 0) return empty;

    const readSize = Math.min(declaredSize, MAX_TAG_BYTES, Math.max(0, file.size - 10));
    const tagBuf = await file.slice(10, 10 + readSize).arrayBuffer();
    let body = new Uint8Array(tagBuf);

    if (version === 3 && (flags & 0x80)) {
      body = deunsync(body);
    }

    let pos = 0;
    if (flags & 0x40) {
      if (version === 3 && body.length >= 4) {
        const extSize = readUint32BE(body, 0);
        pos = 4 + extSize;
      } else if (version === 4 && body.length >= 4) {
        const extSize = readSynchsafe(body, 0);
        pos = extSize;
      }
    }

    let title = '';
    const usltFrames = [];
    const txxxMap = Object.create(null);
    const chapById = Object.create(null);
    const chapOrder = [];
    let ctocChildren = [];

    while (pos + 10 <= body.length) {
      if (body[pos] === 0 && body[pos + 1] === 0 && body[pos + 2] === 0 && body[pos + 3] === 0) {
        break; // padding
      }
      if (!isValidFrameId(body, pos)) break;

      const fid = readAscii(body, pos, pos + 4);
      let fsize = version === 4 ? readSynchsafe(body, pos + 4) : readUint32BE(body, pos + 4);
      const fflags = (body[pos + 8] << 8) | body[pos + 9];

      // Graceful fallback for v2.4 writers that mistakenly emit non-synchsafe sizes
      if (
        version === 4 &&
        (fsize <= 0 || pos + 10 + fsize > body.length) &&
        ((body[pos + 4] | body[pos + 5] | body[pos + 6] | body[pos + 7]) & 0x80)
      ) {
        fsize = readUint32BE(body, pos + 4);
      }

      if (fsize <= 0 || pos + 10 + fsize > body.length) break;

      let payload = body.subarray(pos + 10, pos + 10 + fsize);
      let skipFrame = false;

      if (version === 3) {
        // v2.3 compression (0x80) or encryption (0x40) in second flag byte
        if (fflags & 0x00c0) skipFrame = true;
      } else if (version === 4) {
        // v2.4 compression (0x08) or encryption (0x04)
        if (fflags & 0x000c) {
          skipFrame = true;
        } else {
          if (fflags & 0x0002) payload = deunsync(payload);
          if ((fflags & 0x0001) && payload.length >= 4) payload = payload.subarray(4);
        }
      }

      if (!skipFrame) {
        if (fid === 'TIT2' && payload.length > 0) {
          title = decodeString(payload[0], payload.subarray(1));
        } else if (fid === 'USLT') {
          const u = parseUSLT(payload);
          if (u && u.text) usltFrames.push(u);
        } else if (fid === 'TXXX') {
          const t = parseTXXX(payload);
          if (t && t.desc) txxxMap[t.desc.toUpperCase()] = t.value;
        } else if (fid === 'CHAP') {
          const ch = parseCHAP(payload, version);
          if (ch) {
            chapById[ch.id] = ch;
            chapOrder.push(ch.id);
          }
        } else if (fid === 'CTOC') {
          const ct = parseCTOC(payload);
          if (ct && ((ct.flags & 0x02) || ctocChildren.length === 0)) {
            ctocChildren = ct.children;
          }
        }
      }

      pos += 10 + fsize;
    }

    const orderedIds = ctocChildren.filter(function (cid) { return Boolean(chapById[cid]); });
    for (let i = 0; i < chapOrder.length; i++) {
      if (orderedIds.indexOf(chapOrder[i]) === -1) orderedIds.push(chapOrder[i]);
    }
    const chapters = orderedIds.map(function (cid) { return chapById[cid]; });
    if (ctocChildren.length === 0) {
      chapters.sort(function (a, b) { return a.startMs - b.startMs; });
    }

    let transcript = '';
    if (usltFrames.length > 0) {
      const preferred =
        usltFrames.find(function (u) { return u.desc === '' && (u.lang === 'zho' || u.lang === 'chi'); }) ||
        usltFrames.find(function (u) { return u.desc === ''; }) ||
        usltFrames.slice().sort(function (a, b) { return b.text.length - a.text.length; })[0];
      transcript = preferred ? preferred.text : '';
    }
    if (!transcript.trim()) {
      // A plain FFmpeg re-encode turns USLT into a "lyrics-xxx" TXXX frame. The text is still complete, so use it.
      const key = Object.keys(txxxMap).find(function (k) { return k === 'LYRICS' || k.indexOf('LYRICS-') === 0; });
      if (key) transcript = txxxMap[key];
    }

    let courseMeta = null;
    if (txxxMap[COURSE_META_KEY]) {
      try {
        const parsed = JSON.parse(txxxMap[COURSE_META_KEY]);
        if (parsed && typeof parsed === 'object' && (Array.isArray(parsed.cues) || Array.isArray(parsed.paragraphCues))) {
          if (!Array.isArray(parsed.cues)) parsed.cues = [];
          courseMeta = parsed;
        }
      } catch {
        courseMeta = null;
      }
    }

    return {
      hasTag: true,
      version: version,
      tagSize: declaredSize,
      title: title || (courseMeta && typeof courseMeta.title === 'string' ? courseMeta.title : ''),
      transcript: transcript,
      courseMeta: courseMeta,
      chapters: chapters,
    };
  }

  global.CoursePlayer = global.CoursePlayer || {};
  global.CoursePlayer.ID3 = {
    parseFile: parseFile,
  };
})(window);
