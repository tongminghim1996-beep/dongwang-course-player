(function (global) {
  'use strict';

  function formatTime(seconds) {
    const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  function normalizeHeading(text) {
    return String(text || '')
      .trim()
      .replace(/^讲评\s*[·•:\-：]\s*/, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .replace(/[\s\u3000，。！？、：；“”‘’「」『』（）()【】\[\]—\-·•\|｜.,!?;:'"]+/g, '')
      .toLowerCase();
  }

  function stripNumPrefix(norm) {
    return norm.replace(/^(?:第?[一二三四五六七八九十百零〇两\d]+[章节步题]?|q\d+|quiz\d+)/, '');
  }

  function isQuizHeading(text) {
    return /(?:^|\b)quiz\b|测验|练习题|[一二三四五六七八九十两\d]+\s*道题|仅文字|不进音频/i.test(String(text || ''));
  }

  function isSafeHttpUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function isLocalPathUrl(url) {
    return /^(?:\/Users\/|\/Volumes\/|file:\/\/|\.\.?\/|[A-Za-z]:\\)/.test(url);
  }

  function normForAlign(text) {
    return String(text || '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`~#>\-|│┌└├▼＋+─▶\[\]（）()【】「」『』“”‘’，。！？、：；.,!?;:'"\s\u3000①②③④⑤⑥⑦⑧⑨⑩]+/g, '')
      .toLowerCase();
  }

  function estimateSpokenWeight(text) {
    const plain = String(text || '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`~#>|]/g, ' ');
    let weight = 0;
    const re = /[\u4e00-\u9fff]|[A-Za-z]+|\d+(?:\.\d+)?|[。！？!?；;：:]|[，,、—\-]/g;
    let m;
    while ((m = re.exec(plain)) !== null) {
      const tok = m[0];
      const code = tok.charCodeAt(0);
      if (code >= 0x4e00 && code <= 0x9fff) {
        weight += 1.0;
      } else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
        if (tok.length <= 4 && tok === tok.toUpperCase()) {
          weight += tok.length * 1.35;
        } else {
          const vowels = tok.toLowerCase().match(/[aeiouy]+/g);
          weight += Math.max(1, vowels ? vowels.length : 1) * 1.22;
        }
      } else if (code >= 48 && code <= 57) {
        if (tok.length === 2 && Number(tok) >= 10) {
          weight += 2.3;
        } else if (tok.length === 4) {
          weight += 3.5;
        } else {
          weight += tok.length * 1.15;
        }
      } else if ('。！？!?；;：:'.indexOf(tok) !== -1) {
        weight += 2.2;
      } else {
        weight += 1.1;
      }
    }
    return Math.max(weight, 1.0);
  }

  function makePreview(text, limit) {
    const maxLen = limit || 26;
    const plain = String(text || '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`~#>]/g, '')
      .replace(/^\s*(?:[-*+]|\d+\.)\s+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    return plain.length > maxLen ? plain.slice(0, maxLen) + '…' : plain;
  }

  /**
   * Append safe inline Markdown (code, links, bold, italic, strikethrough) using pure DOM nodes.
   * Never uses innerHTML.
   */
  function appendInline(parent, text) {
    const src = String(text || '');
    const tokenRe = /(`[^`\n]+`)|(\[([^\]\n]+)\]\(([^)\n]+)\))|(\*\*([^*\n]+)\*\*)|(__([^_\n]+)__)|(~~([^~\n]+)~~)|(\*([^*\n]+)\*)/g;
    let last = 0;
    let match;

    while ((match = tokenRe.exec(src)) !== null) {
      if (match.index > last) {
        parent.appendChild(document.createTextNode(src.slice(last, match.index)));
      }

      if (match[1]) {
        const code = document.createElement('code');
        code.textContent = match[1].slice(1, -1);
        parent.appendChild(code);
      } else if (match[2]) {
        const label = match[3];
        let href = match[4].trim();
        if (href.startsWith('<') && href.endsWith('>')) {
          href = href.slice(1, -1).trim();
        }
        if (isSafeHttpUrl(href)) {
          const a = document.createElement('a');
          a.href = href;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          appendInline(a, label);
          parent.appendChild(a);
        } else if (isLocalPathUrl(href)) {
          const span = document.createElement('span');
          span.className = 'local-ref';
          span.textContent = label;
          parent.appendChild(span);
        } else {
          parent.appendChild(document.createTextNode(label));
        }
      } else if (match[5] || match[7]) {
        const strong = document.createElement('strong');
        appendInline(strong, match[6] || match[8]);
        parent.appendChild(strong);
      } else if (match[9]) {
        const del = document.createElement('del');
        appendInline(del, match[10]);
        parent.appendChild(del);
      } else if (match[11]) {
        const em = document.createElement('em');
        appendInline(em, match[12]);
        parent.appendChild(em);
      }

      last = tokenRe.lastIndex;
    }

    if (last < src.length) {
      parent.appendChild(document.createTextNode(src.slice(last)));
    }
  }

  function splitTableRow(line) {
    let trimmed = line.trim();
    if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
    if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
    return trimmed.split('|').map(function (c) { return c.trim(); });
  }

  function isTableDivider(line) {
    return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
  }

  function extractMarkdownHeadings(lines) {
    const headings = [];
    let fence = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fm = line.match(/^\s*(`{3,}|~{3,})/);
      if (fm) {
        const ch = fm[1][0];
        if (!fence) fence = { ch: ch, len: fm[1].length };
        else if (fence.ch === ch && fm[1].length >= fence.len) fence = null;
        continue;
      }
      if (fence) continue;
      const hm = line.match(/^(#{1,4})[ \t]+(.+?)\s*#*\s*$/);
      if (hm) {
        headings.push({ lineNo: i + 1, level: hm[1].length, raw: hm[2].trim() });
      }
    }
    return headings;
  }

  /**
   * Match ID3 CHAP chapters onto Markdown headings when TXXX cues are absent
   * (for example, opening an older MP3 together with a separate .md file).
   */
  function matchChaptersToHeadings(chapters, lines) {
    const headings = extractMarkdownHeadings(lines);
    const cues = [];
    let cursor = 0;
    const firstHeadingLine = headings.length ? headings[0].lineNo : null;
    const hasIntroBefore = firstHeadingLine
      ? lines.slice(0, firstHeadingLine - 1).join('\n').trim().length > 0
      : false;

    for (let idx = 0; idx < chapters.length; idx++) {
      const ch = chapters[idx];
      const title = ch.title || ('章节 ' + (idx + 1));

      if (idx === 0 && (title === '开场' || ch.startMs === 0)) {
        if (headings.length && headings[0].level === 1 && !hasIntroBefore) {
          cues.push({
            index: idx,
            startMs: ch.startMs,
            endMs: ch.endMs,
            chapter: title,
            heading: headings[0].raw,
            anchorLine: headings[0].lineNo,
          });
          cursor = 1;
          continue;
        }
        if (hasIntroBefore || title === '开场') {
          cues.push({
            index: idx,
            startMs: ch.startMs,
            endMs: ch.endMs,
            chapter: title,
            heading: title,
            anchorLine: 1,
          });
          continue;
        }
      }

      const chNorm = normalizeHeading(title);
      const chCore = stripNumPrefix(chNorm);
      let bestIdx = -1;

      for (let i = cursor; i < headings.length; i++) {
        const hNorm = normalizeHeading(headings[i].raw);
        const hCore = stripNumPrefix(hNorm);
        if (hNorm === chNorm || (chCore.length >= 3 && hCore === chCore)) {
          bestIdx = i;
          break;
        }
      }

      if (bestIdx === -1 && chNorm.length >= 3) {
        for (let i = cursor; i < headings.length; i++) {
          const hNorm = normalizeHeading(headings[i].raw);
          const hCore = stripNumPrefix(hNorm);
          if (hNorm.indexOf(chCore || chNorm) !== -1 || (hCore.length >= 3 && chNorm.indexOf(hCore) !== -1)) {
            bestIdx = i;
            break;
          }
        }
      }

      if (bestIdx !== -1) {
        cues.push({
          index: idx,
          startMs: ch.startMs,
          endMs: ch.endMs,
          chapter: title,
          heading: headings[bestIdx].raw,
          anchorLine: headings[bestIdx].lineNo,
        });
        cursor = bestIdx + 1;
      } else {
        cues.push({
          index: idx,
          startMs: ch.startMs,
          endMs: ch.endMs,
          chapter: title,
          heading: null,
          anchorLine: null,
        });
      }
    }
    return cues;
  }

  function looksLikeLegacyTimestampText(text) {
    const blocks = text.trim().split(/\r?\n\s*\n/);
    if (!blocks.length) return false;
    const first = blocks[0].trim();
    if (/^#{1,6}[ \t]+/.test(first)) return false;
    return /^(?:(\d+):(\d{2})(?::(\d{2}))?|Quiz)[ \t\u3000]+[^\n]+$/.test(first);
  }

  function makeCueButton(cue, onJump, isParagraph) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = isParagraph ? 'cue para-cue' : 'cue chapter-cue';
    btn.dataset.cueIndex = String(cue.index);
    btn.dataset.startMs = String(Math.round(cue.startMs));
    const labelTime = formatTime(cue.startMs / 1000);
    btn.textContent = isParagraph ? '▶ ' + labelTime : '▶  ' + labelTime;
    const desc = cue.preview || cue.heading || cue.chapter || labelTime;
    btn.setAttribute('aria-label', '从 ' + desc + ' (' + labelTime + ') 开始播放');
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      onJump(cue.startMs / 1000, cue);
    });
    return btn;
  }

  function renderLegacyText(container, text, onJump, audioDurationMs) {
    const renderedCues = [];
    const parts = text.trim().split(/\r?\n\s*\n/);
    const sections = [];
    let current = { cue: null, isQuiz: false, title: '', paras: [] };

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i].trim();
      if (!part) continue;
      const m = part.match(/^(?:(?:(\d+):)?(\d+):(\d{2})|Quiz)[ \t\u3000]+([^\n]+)$/);
      if (m) {
        if (current.title || current.paras.length) sections.push(current);
        const title = m[4].trim();
        if (m[2] !== undefined) {
          const hrs = m[1] ? Number(m[1]) : 0;
          const mins = Number(m[2]);
          const secs = Number(m[3]);
          const startMs = (hrs * 3600 + mins * 60 + secs) * 1000;
          current = {
            cue: {
              index: sections.length,
              startMs: startMs,
              endMs: null,
              chapter: title,
              heading: title,
              anchorLine: null,
            },
            isQuiz: false,
            title: title,
            paras: [],
          };
        } else {
          current = { cue: null, isQuiz: true, title: title, paras: [] };
        }
      } else {
        current.paras.push(part);
      }
    }
    if (current.title || current.paras.length) sections.push(current);

    let firstHeadingUsed = false;
    for (let s = 0; s < sections.length; s++) {
      const secData = sections[s];
      const section = document.createElement('section');
      section.className = 'lesson-section';
      if (secData.isQuiz) section.classList.add('quiz-section');

      let endMs = null;
      if (secData.cue) {
        for (let nxt = s + 1; nxt < sections.length; nxt++) {
          if (sections[nxt].cue) {
            endMs = sections[nxt].cue.startMs;
            break;
          }
        }
        if (endMs == null && audioDurationMs && audioDurationMs > secData.cue.startMs) {
          endMs = audioDurationMs;
        }
      }

      const showMultiPara = Boolean(secData.cue && secData.paras.length > 1 && endMs && endMs > secData.cue.startMs);

      if (secData.title) {
        if (secData.isQuiz) {
          const cueRow = document.createElement('div');
          cueRow.className = 'cue-row';
          const tag = document.createElement('span');
          tag.className = 'text-only-tag';
          tag.textContent = '仅文字';
          cueRow.appendChild(tag);
          section.appendChild(cueRow);
        } else if (secData.cue && !showMultiPara) {
          const cueRow = document.createElement('div');
          cueRow.className = 'cue-row';
          const cueObj = Object.assign({}, secData.cue, { index: renderedCues.length, endMs: endMs, isParagraph: false });
          const btn = makeCueButton(cueObj, onJump, false);
          cueRow.appendChild(btn);
          section.appendChild(cueRow);
          renderedCues.push({ cue: cueObj, button: btn, target: section, section: section, isParagraph: false });
        }
        const heading = document.createElement(firstHeadingUsed ? 'h2' : 'h1');
        firstHeadingUsed = true;
        heading.textContent = secData.title;
        section.appendChild(heading);
      }

      if (showMultiPara) {
        const weights = secData.paras.map(estimateSpokenWeight);
        const totalW = weights.reduce(function (a, b) { return a + b; }, 0) + 3.0 * (secData.paras.length - 1);
        let acc = 0;
        for (let k = 0; k < secData.paras.length; k++) {
          const pStart = Math.round(secData.cue.startMs + (endMs - secData.cue.startMs) * (acc / totalW));
          acc += weights[k] + (k < secData.paras.length - 1 ? 3.0 : 0);
          const pEnd = k + 1 < secData.paras.length
            ? Math.round(secData.cue.startMs + (endMs - secData.cue.startMs) * (acc / totalW))
            : endMs;
          const p = document.createElement('p');
          p.className = 'para-block para-inline';
          p.style.whiteSpace = 'pre-wrap';
          const pCue = {
            index: renderedCues.length,
            startMs: pStart,
            endMs: pEnd,
            chapter: secData.title,
            heading: secData.title,
            preview: makePreview(secData.paras[k]),
            isParagraph: true,
          };
          const btn = makeCueButton(pCue, onJump, true);
          p.appendChild(btn);
          p.appendChild(document.createTextNode(secData.paras[k]));
          section.appendChild(p);
          renderedCues.push({ cue: pCue, button: btn, target: p, section: section, isParagraph: true });
        }
      } else {
        for (let k = 0; k < secData.paras.length; k++) {
          const p = document.createElement('p');
          p.style.whiteSpace = 'pre-wrap';
          p.textContent = secData.paras[k];
          section.appendChild(p);
        }
      }

      container.appendChild(section);
    }

    return renderedCues;
  }

  function extractNestedSublistItems(itemLines, itemStartLine) {
    if (itemLines.length < 3) return null;
    const subRe = /^[ \t]{2,}(?:[-*+]|\d+\.)[ \t]+/;
    const subIndices = [];
    for (let idx = 1; idx < itemLines.length; idx++) {
      if (subRe.test(itemLines[idx])) subIndices.push(idx);
    }
    if (subIndices.length < 2) return null;

    const firstSub = subIndices[0];
    const leadLines = itemLines.slice(0, firstSub);
    const subItems = [];
    for (let pos = 0; pos < subIndices.length; pos++) {
      const startRel = subIndices[pos];
      const endRel = pos + 1 < subIndices.length ? subIndices[pos + 1] : itemLines.length;
      const linesSlice = itemLines.slice(startRel, endRel);
      subItems.push({
        startLine: itemStartLine + startRel,
        endLine: itemStartLine + endRel - 1,
        rawLines: linesSlice,
        text: linesSlice.join('\n'),
        ordered: /^[ \t]{2,}\d+\.[ \t]+/.test(linesSlice[0]),
      });
    }
    let maxLen = 0;
    let totalLen = 0;
    for (let k = 0; k < subItems.length; k++) {
      const l = normForAlign(subItems[k].text).length;
      totalLen += l;
      if (l > maxLen) maxLen = l;
    }
    if (maxLen >= 95 || totalLen >= 200) {
      return {
        leadLines: leadLines,
        leadStartLine: itemStartLine,
        leadEndLine: itemStartLine + firstSub - 1,
        leadText: leadLines.join('\n'),
        subItems: subItems,
      };
    }
    return null;
  }

  function dedentLines(rawLines) {
    let minIndent = Infinity;
    for (let i = 0; i < rawLines.length; i++) {
      if (!rawLines[i].trim()) continue;
      const m = rawLines[i].match(/^([ \t]+)/);
      if (m) {
        if (m[1].length < minIndent) minIndent = m[1].length;
      } else {
        minIndent = 0;
      }
    }
    if (!Number.isFinite(minIndent) || minIndent <= 0) return rawLines.slice();
    return rawLines.map(function (ln) {
      return ln.length >= minIndent ? ln.slice(minIndent) : ln.trimStart();
    });
  }

  function renderSimpleBlocks(target, lines) {
    let i = 0;
    const endIdx = lines.length;
    while (i < endIdx) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        const qLines = [];
        while (i < endIdx && /^\s*>\s?/.test(lines[i])) {
          qLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        const bq = document.createElement('blockquote');
        renderSimpleBlocks(bq, qLines);
        target.appendChild(bq);
        continue;
      }
      if (/^\s*[-*+][ \t]+/.test(line)) {
        const ul = document.createElement('ul');
        ul.className = 'nested-list';
        while (i < endIdx && /^\s*[-*+][ \t]+/.test(lines[i])) {
          const itemParts = [lines[i].replace(/^\s*[-*+][ \t]+/, '')];
          i++;
          while (i < endIdx && /^[ \t]{2,}\S/.test(lines[i]) && !/^\s*[-*+][ \t]+/.test(lines[i])) {
            itemParts.push(lines[i].trim());
            i++;
          }
          const li = document.createElement('li');
          for (let k = 0; k < itemParts.length; k++) {
            if (k > 0) li.appendChild(document.createElement('br'));
            appendInline(li, itemParts[k]);
          }
          ul.appendChild(li);
        }
        target.appendChild(ul);
        continue;
      }
      if (/^\s*\d+\.[ \t]+/.test(line)) {
        const ol = document.createElement('ol');
        ol.className = 'nested-list';
        const firstNum = line.match(/^\s*(\d+)\./);
        if (firstNum && Number(firstNum[1]) > 1) ol.start = Number(firstNum[1]);
        while (i < endIdx && /^\s*\d+\.[ \t]+/.test(lines[i])) {
          const itemParts = [lines[i].replace(/^\s*\d+\.[ \t]+/, '')];
          i++;
          while (i < endIdx && /^[ \t]{2,}\S/.test(lines[i]) && !/^\s*\d+\.[ \t]+/.test(lines[i])) {
            itemParts.push(lines[i].trim());
            i++;
          }
          const li = document.createElement('li');
          for (let k = 0; k < itemParts.length; k++) {
            if (k > 0) li.appendChild(document.createElement('br'));
            appendInline(li, itemParts[k]);
          }
          ol.appendChild(li);
        }
        target.appendChild(ol);
        continue;
      }
      const pLines = [];
      while (
        i < endIdx &&
        lines[i].trim() &&
        !/^\s*>\s?/.test(lines[i]) &&
        !/^\s*[-*+][ \t]+/.test(lines[i]) &&
        !/^\s*\d+\.[ \t]+/.test(lines[i])
      ) {
        pLines.push(lines[i]);
        i++;
      }
      const p = document.createElement('p');
      for (let k = 0; k < pLines.length; k++) {
        if (k > 0) p.appendChild(document.createElement('br'));
        appendInline(p, pLines[k]);
      }
      target.appendChild(p);
    }
  }

  /**
   * Parse lines [0 .. lines.length) (whose first line corresponds to 1-based `baseLineNo`)
   * into structured Markdown block descriptors matching course.py's extract_reading_blocks.
   */
  function parseMarkdownBlocks(lines, baseLineNo) {
    const blocks = [];
    let i = 0;
    const endIdx = lines.length;

    while (i < endIdx) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }

      const startLine = baseLineNo + i;

      // Fenced code block
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})\s*([^\s`~]*)\s*$/);
      if (fenceMatch) {
        const marker = fenceMatch[1][0];
        const minLen = fenceMatch[1].length;
        const lang = fenceMatch[2] || '';
        const codeLines = [];
        i++;
        while (i < endIdx) {
          const closeMatch = lines[i].match(/^\s*(`{3,}|~{3,})\s*$/);
          if (closeMatch && closeMatch[1][0] === marker && closeMatch[1].length >= minLen) {
            i++;
            break;
          }
          codeLines.push(lines[i]);
          i++;
        }
        blocks.push({
          kind: 'code',
          lang: lang,
          codeLines: codeLines,
          startLine: startLine,
          endLine: baseLineNo + i - 1,
          text: codeLines.join('\n'),
        });
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        blocks.push({ kind: 'hr', startLine: startLine, endLine: startLine, text: '' });
        i++;
        continue;
      }

      // Heading
      const headMatch = line.match(/^(#{1,4})[ \t]+(.+?)\s*#*\s*$/);
      if (headMatch) {
        const level = headMatch[1].length;
        blocks.push({
          kind: 'h' + level,
          level: level,
          raw: headMatch[2].trim(),
          startLine: startLine,
          endLine: startLine,
          text: headMatch[2].trim(),
        });
        i++;
        continue;
      }

      // Blockquote
      if (/^\s*>\s?/.test(line)) {
        const quoteLines = [];
        while (i < endIdx && /^\s*>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        blocks.push({
          kind: 'quote',
          quoteLines: quoteLines,
          startLine: startLine,
          endLine: baseLineNo + i - 1,
          text: quoteLines.join('\n'),
        });
        continue;
      }

      // GFM Table
      if (line.indexOf('|') !== -1 && i + 1 < endIdx && isTableDivider(lines[i + 1])) {
        const headers = splitTableRow(line);
        const rawTable = [line];
        i += 2;
        const rows = [];
        while (i < endIdx && lines[i].trim() && lines[i].indexOf('|') !== -1) {
          rawTable.push(lines[i]);
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        blocks.push({
          kind: 'table',
          headers: headers,
          rows: rows,
          startLine: startLine,
          endLine: baseLineNo + i - 1,
          text: rawTable.join('\n'),
        });
        continue;
      }

      // Top-level unordered or ordered list
      const lmU = line.match(/^([ \t]*)[-*+][ \t]+/);
      const lmO = line.match(/^([ \t]*)\d+\.[ \t]+/);
      if ((lmU && lmU[1].length < 2) || (lmO && lmO[1].length < 2)) {
        const ordered = Boolean(lmO && !lmU);
        const itemRe = ordered ? /^[ \t]{0,1}\d+\.[ \t]+/ : /^[ \t]{0,1}[-*+][ \t]+/;
        const firstNumMatch = ordered ? line.match(/^[ \t]{0,1}(\d+)\./) : null;
        const startNum = firstNumMatch ? Number(firstNumMatch[1]) : 1;
        const items = [];
        while (i < endIdx && itemRe.test(lines[i])) {
          const itemStart = baseLineNo + i;
          const itemLines = [lines[i]];
          i++;
          while (i < endIdx && lines[i].trim() && !itemRe.test(lines[i]) && /^[ \t]{2,}\S/.test(lines[i])) {
            itemLines.push(lines[i]);
            i++;
          }
          items.push({
            startLine: itemStart,
            endLine: baseLineNo + i - 1,
            rawLines: itemLines,
            text: itemLines.join('\n'),
            nestedSublist: extractNestedSublistItems(itemLines, itemStart),
          });
        }
        let totalChars = 0;
        let maxItem = 0;
        let hasNestedSplit = false;
        for (let k = 0; k < items.length; k++) {
          const len = normForAlign(items[k].text).length;
          totalChars += len;
          if (len > maxItem) maxItem = len;
          if (items[k].nestedSublist) hasNestedSplit = true;
        }
        const splitList = (items.length > 1 && (maxItem >= 65 || totalChars >= 180)) || hasNestedSplit;
        blocks.push({
          kind: splitList ? 'split-list' : 'list',
          ordered: ordered,
          startNum: startNum,
          items: items,
          startLine: startLine,
          endLine: baseLineNo + i - 1,
          text: items.map(function (x) { return x.text; }).join('\n'),
        });
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (i < endIdx && lines[i].trim()) {
        if (
          paraLines.length > 0 &&
          (/^\s*(?:`{3,}|~{3,})/.test(lines[i]) ||
            /^#{1,4}[ \t]+/.test(lines[i]) ||
            /^\s*>\s?/.test(lines[i]) ||
            /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i]) ||
            /^[ \t]{0,1}[-*+][ \t]+/.test(lines[i]) ||
            /^[ \t]{0,1}\d+\.[ \t]+/.test(lines[i]) ||
            (lines[i].indexOf('|') !== -1 && i + 1 < endIdx && isTableDivider(lines[i + 1])))
        ) {
          break;
        }
        paraLines.push(lines[i]);
        i++;
      }
      blocks.push({
        kind: 'p',
        paraLines: paraLines,
        startLine: startLine,
        endLine: baseLineNo + i - 1,
        text: paraLines.join('\n'),
      });
    }

    return blocks;
  }

  function renderCodeElement(block) {
    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    if (block.lang && block.lang.toLowerCase() !== 'text' && block.lang.toLowerCase() !== 'plain') {
      const badge = document.createElement('div');
      badge.className = 'code-lang';
      badge.textContent = block.lang;
      wrap.appendChild(badge);
    }
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = block.codeLines.join('\n');
    pre.appendChild(code);
    wrap.appendChild(pre);
    return wrap;
  }

  function renderTableElement(block) {
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    for (let c = 0; c < block.headers.length; c++) {
      const th = document.createElement('th');
      appendInline(th, block.headers[c]);
      headTr.appendChild(th);
    }
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (let r = 0; r < block.rows.length; r++) {
      const tr = document.createElement('tr');
      for (let c = 0; c < block.headers.length; c++) {
        const td = document.createElement('td');
        appendInline(td, block.rows[r][c] || '');
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function renderQuoteElement(block) {
    const bq = document.createElement('blockquote');
    renderSimpleBlocks(bq, block.quoteLines);
    return bq;
  }

  function renderParagraphElement(block) {
    const p = document.createElement('p');
    for (let k = 0; k < block.paraLines.length; k++) {
      if (k > 0) p.appendChild(document.createElement('br'));
      appendInline(p, block.paraLines[k]);
    }
    return p;
  }

  function renderListItemContent(li, item, stripRe, registerParaBlock) {
    const nested = registerParaBlock ? item.nestedSublist : null;
    if (nested) {
      const leadDiv = document.createElement('div');
      leadDiv.className = 'li-lead';
      const firstClean = nested.leadLines[0].replace(stripRe, '');
      appendInline(leadDiv, firstClean);
      if (nested.leadLines.length > 1) {
        const rest = dedentLines(nested.leadLines.slice(1));
        renderSimpleBlocks(leadDiv, rest);
      }
      li.appendChild(leadDiv);

      if (normForAlign(nested.leadText).length > 45) {
        leadDiv.classList.add('para-block', 'para-inline');
        registerParaBlock({
          startLine: nested.leadStartLine,
          endLine: nested.leadEndLine,
          text: nested.leadText,
          element: leadDiv,
          inlineTarget: leadDiv,
        });
      }

      const subList = document.createElement(nested.subItems[0].ordered ? 'ol' : 'ul');
      subList.className = 'nested-list';
      for (let s = 0; s < nested.subItems.length; s++) {
        const sub = nested.subItems[s];
        const subLi = document.createElement('li');
        subLi.className = 'para-block para-inline para-sub-li';
        const subStrip = sub.ordered ? /^[ \t]*\d+\.[ \t]+/ : /^[ \t]*[-*+][ \t]+/;
        const headLine = sub.rawLines[0].replace(subStrip, '');
        appendInline(subLi, headLine);
        if (sub.rawLines.length > 1) {
          const cont = dedentLines(sub.rawLines.slice(1));
          const hasBlockCont = cont.some(function (l) {
            return /^\s*(?:>\s?|[-*+][ \t]+|\d+\.[ \t]+)/.test(l);
          });
          if (hasBlockCont) {
            renderSimpleBlocks(subLi, cont);
          } else {
            for (let c = 0; c < cont.length; c++) {
              const p = document.createElement('p');
              p.className = 'li-cont-p';
              appendInline(p, cont[c]);
              subLi.appendChild(p);
            }
          }
        }
        subList.appendChild(subLi);
        registerParaBlock({
          startLine: sub.startLine,
          endLine: sub.endLine,
          text: sub.text,
          element: subLi,
          inlineTarget: subLi,
        });
      }
      li.appendChild(subList);
      return;
    }

    const firstClean = item.rawLines[0].replace(stripRe, '');
    if (item.rawLines.length === 1) {
      appendInline(li, firstClean);
      return;
    }

    const contLines = dedentLines(item.rawLines.slice(1));
    const hasNestedStructure = contLines.some(function (l) {
      return /^\s*(?:>\s?|[-*+][ \t]+|\d+\.[ \t]+)/.test(l);
    });
    if (hasNestedStructure) {
      const leadSpan = document.createElement('div');
      leadSpan.className = 'li-lead';
      appendInline(leadSpan, firstClean);
      li.appendChild(leadSpan);
      renderSimpleBlocks(li, contLines);
      li._inlineCueTarget = leadSpan;
    } else {
      appendInline(li, firstClean);
      for (let c = 0; c < contLines.length; c++) {
        const p = document.createElement('p');
        p.className = 'li-cont-p';
        appendInline(p, contLines[c]);
        li.appendChild(p);
      }
    }
  }

  function renderCompactListElement(block) {
    const listEl = document.createElement(block.ordered ? 'ol' : 'ul');
    if (block.ordered && block.startNum > 1) listEl.start = block.startNum;
    const stripRe = block.ordered ? /^[ \t]*\d+\.[ \t]+/ : /^[ \t]*[-*+][ \t]+/;
    for (let k = 0; k < block.items.length; k++) {
      const li = document.createElement('li');
      renderListItemContent(li, block.items[k], stripRe, null);
      listEl.appendChild(li);
    }
    return listEl;
  }

  function renderSingleBlockElement(block) {
    if (block.kind === 'p') return renderParagraphElement(block);
    if (block.kind === 'code') return renderCodeElement(block);
    if (block.kind === 'table') return renderTableElement(block);
    if (block.kind === 'quote') return renderQuoteElement(block);
    if (block.kind === 'list') return renderCompactListElement(block);
    if (block.kind === 'hr') return document.createElement('hr');
    if (block.kind.startsWith('h')) {
      const h = document.createElement('h' + block.level);
      appendInline(h, block.raw);
      return h;
    }
    return null;
  }

  /**
   * Render a slice of Markdown lines into `sectionEl`, returning natural paragraph
   * block descriptors (with exact 1-based startLine/endLine) when `collectParaBlocks` is true.
   */
  function renderSectionBlocks(sectionEl, sliceLines, baseLineNo, collectParaBlocks) {
    const rawBlocks = parseMarkdownBlocks(sliceLines, baseLineNo);
    const paraBlocks = [];
    let firstHeadingEl = null;

    function registerParaBlock(pb) {
      if (!collectParaBlocks) return;
      pb.element.dataset.startLine = String(pb.startLine);
      pb.element.dataset.endLine = String(pb.endLine);
      paraBlocks.push(pb);
    }

    function appendWrappedGroup(parts, startLine, endLine, text) {
      const wrap = document.createElement('div');
      wrap.className = collectParaBlocks ? 'para-block para-group' : 'block-group';
      for (let p = 0; p < parts.length; p++) {
        if (parts[p]) wrap.appendChild(parts[p]);
      }
      sectionEl.appendChild(wrap);
      registerParaBlock({
        startLine: startLine,
        endLine: endLine,
        text: text,
        element: wrap,
        inlineTarget: null,
      });
    }

    let idx = 0;
    while (idx < rawBlocks.length) {
      const b = rawBlocks[idx];

      if (b.kind === 'hr') {
        sectionEl.appendChild(document.createElement('hr'));
        idx++;
        continue;
      }

      if (b.kind === 'h1' || b.kind === 'h2') {
        const h = document.createElement('h' + b.level);
        appendInline(h, b.raw);
        if (!firstHeadingEl) firstHeadingEl = h;
        sectionEl.appendChild(h);
        idx++;
        continue;
      }

      if (b.kind === 'h3' || b.kind === 'h4') {
        const nxt = idx + 1 < rawBlocks.length ? rawBlocks[idx + 1] : null;
        if (
          collectParaBlocks &&
          nxt &&
          (nxt.kind === 'p' || nxt.kind === 'quote' || nxt.kind === 'table' || nxt.kind === 'code' || nxt.kind === 'list')
        ) {
          const nxtStrip = nxt.text.trim();
          const nxtNormLen = normForAlign(nxtStrip).length;
          const nxt2 = idx + 2 < rawBlocks.length ? rawBlocks[idx + 2] : null;
          if (
            nxt.kind === 'p' &&
            nxtNormLen <= 55 &&
            (nxtStrip.endsWith('：') || nxtStrip.endsWith(':')) &&
            nxt2 &&
            (nxt2.kind === 'list' || nxt2.kind === 'code' || nxt2.kind === 'table' || nxt2.kind === 'quote')
          ) {
            appendWrappedGroup(
              [renderSingleBlockElement(b), renderSingleBlockElement(nxt), renderSingleBlockElement(nxt2)],
              b.startLine,
              nxt2.endLine,
              b.text + '\n' + nxt.text + '\n' + nxt2.text
            );
            idx += 3;
            continue;
          }
          appendWrappedGroup(
            [renderSingleBlockElement(b), renderSingleBlockElement(nxt)],
            b.startLine,
            nxt.endLine,
            b.text + '\n' + nxt.text
          );
          idx += 2;
          continue;
        }
        const h = document.createElement('h' + b.level);
        appendInline(h, b.raw);
        sectionEl.appendChild(h);
        idx++;
        continue;
      }

      if (b.kind === 'p') {
        const bStrip = b.text.trim();
        const bNormLen = normForAlign(bStrip).length;
        const nxt = idx + 1 < rawBlocks.length ? rawBlocks[idx + 1] : null;

        if (
          collectParaBlocks &&
          nxt &&
          bNormLen <= 55 &&
          (bStrip.endsWith('：') || bStrip.endsWith(':')) &&
          (nxt.kind === 'list' || nxt.kind === 'code' || nxt.kind === 'table' || nxt.kind === 'quote')
        ) {
          appendWrappedGroup(
            [renderParagraphElement(b), renderSingleBlockElement(nxt)],
            b.startLine,
            nxt.endLine,
            b.text + '\n' + nxt.text
          );
          idx += 2;
          continue;
        }

        if (
          collectParaBlocks &&
          nxt &&
          bNormLen <= 32 &&
          (bStrip.endsWith('：') || bStrip.endsWith(':') || bStrip.endsWith('！') || bStrip.endsWith('!')) &&
          nxt.kind === 'split-list'
        ) {
          const p = renderParagraphElement(b);
          p.className = 'list-lead-p';
          sectionEl.appendChild(p);
          idx++;
          continue;
        }

        const p = renderParagraphElement(b);
        if (collectParaBlocks) p.className = 'para-block para-inline';
        sectionEl.appendChild(p);
        registerParaBlock({
          startLine: b.startLine,
          endLine: b.endLine,
          text: b.text,
          element: p,
          inlineTarget: p,
        });
        idx++;
        continue;
      }

      if (b.kind === 'split-list') {
        const listEl = document.createElement(b.ordered ? 'ol' : 'ul');
        if (b.ordered && b.startNum > 1) listEl.start = b.startNum;
        const stripRe = b.ordered ? /^[ \t]*\d+\.[ \t]+/ : /^[ \t]*[-*+][ \t]+/;
        for (let k = 0; k < b.items.length; k++) {
          const item = b.items[k];
          const li = document.createElement('li');
          if (item.nestedSublist && collectParaBlocks) {
            li.className = 'li-parent';
            renderListItemContent(li, item, stripRe, registerParaBlock);
          } else {
            if (collectParaBlocks) li.className = 'para-block para-inline';
            renderListItemContent(li, item, stripRe, null);
            registerParaBlock({
              startLine: item.startLine,
              endLine: item.endLine,
              text: item.text,
              element: li,
              inlineTarget: li._inlineCueTarget || li,
            });
          }
          listEl.appendChild(li);
        }
        sectionEl.appendChild(listEl);
        idx++;
        continue;
      }

      // Compact list, code, table, or quote
      const el = renderSingleBlockElement(b);
      if (collectParaBlocks) {
        appendWrappedGroup([el], b.startLine, b.endLine, b.text);
      } else if (el) {
        sectionEl.appendChild(el);
      }
      idx++;
    }

    return { paraBlocks: paraBlocks, firstHeadingEl: firstHeadingEl };
  }

  function attachParaCueButton(pb, cueObj, onJump) {
    const btn = makeCueButton(cueObj, onJump, true);
    if (pb.inlineTarget) {
      pb.inlineTarget.insertBefore(btn, pb.inlineTarget.firstChild);
    } else {
      const row = document.createElement('div');
      row.className = 'para-cue-row';
      row.appendChild(btn);
      pb.element.insertBefore(row, pb.element.firstChild);
    }
    return btn;
  }

  function assignSectionParagraphCues(paraBlocks, chapterCue, embeddedParaCues, sectionStartLine, sectionEndLine, fallbackEndMs, measuredOnly) {
    if (!paraBlocks.length) return [];

    // Filter embedded paragraphCues belonging to this section
    const matchedEmbedded = [];
    if (Array.isArray(embeddedParaCues) && embeddedParaCues.length > 0) {
      for (let i = 0; i < embeddedParaCues.length; i++) {
        const pc = embeddedParaCues[i];
        const byChapter = chapterCue && typeof pc.chapterIndex === 'number' && pc.chapterIndex === chapterCue.index;
        const byLine =
          typeof pc.anchorLine === 'number' &&
          pc.anchorLine >= sectionStartLine &&
          pc.anchorLine <= sectionEndLine;
        if (byChapter || byLine) {
          matchedEmbedded.push(pc);
        }
      }
    }

    const chStartMs = chapterCue ? Number(chapterCue.startMs) || 0 : 0;
    const chEndMs =
      chapterCue && chapterCue.endMs != null && chapterCue.endMs > chStartMs
        ? Number(chapterCue.endMs)
        : fallbackEndMs != null && fallbackEndMs > chStartMs
          ? fallbackEndMs
          : chStartMs;

    const assigned = new Array(paraBlocks.length).fill(null);

    if (matchedEmbedded.length > 0) {
      const used = new Set();
      // Pass 1: exact startLine match
      for (let b = 0; b < paraBlocks.length; b++) {
        const pb = paraBlocks[b];
        for (let i = 0; i < matchedEmbedded.length; i++) {
          if (used.has(i)) continue;
          if (matchedEmbedded[i].anchorLine === pb.startLine) {
            assigned[b] = matchedEmbedded[i];
            used.add(i);
            break;
          }
        }
      }
      // Pass 2: containing line range or close proximity (+/- 2 lines)
      for (let b = 0; b < paraBlocks.length; b++) {
        if (assigned[b]) continue;
        const pb = paraBlocks[b];
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let i = 0; i < matchedEmbedded.length; i++) {
          if (used.has(i)) continue;
          const al = matchedEmbedded[i].anchorLine;
          if (typeof al !== 'number') continue;
          const inRange = al >= pb.startLine && al <= pb.endLine;
          const dist = inRange ? 0 : Math.min(Math.abs(al - pb.startLine), Math.abs(al - pb.endLine));
          if (dist <= (measuredOnly ? 0 : 2) && dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        if (bestIdx !== -1) {
          assigned[b] = matchedEmbedded[bestIdx];
          used.add(bestIdx);
        }
      }
    }

    if (measuredOnly) {
      // v3 timecodes are measured from the recording. A block without one is not read aloud, so never guess.
      return paraBlocks.map(function (pb, k) {
        const a = assigned[k];
        if (!a) return null;
        return {
          startMs: Number(a.startMs),
          endMs: Number(a.endMs),
          chapter: chapterCue ? chapterCue.chapter || chapterCue.heading || '' : '',
          heading: chapterCue ? chapterCue.heading || chapterCue.chapter || '' : '',
          preview: a.preview || makePreview(pb.text),
          anchorLine: pb.startLine,
          endLine: pb.endLine,
          isParagraph: true,
        };
      });
    }

    // Fill any remaining unassigned blocks proportionally between anchored neighbors (or across chapter span for legacy MP3s)
    const starts = assigned.map(function (a) { return a ? Number(a.startMs) : null; });
    if (starts[0] === null) starts[0] = chStartMs;

    let i = 0;
    while (i < paraBlocks.length) {
      if (starts[i] === null) {
        let j = i;
        while (j < paraBlocks.length && starts[j] === null) j++;
        const leftT = i > 0 ? starts[i - 1] : chStartMs;
        const rightT = j < paraBlocks.length ? starts[j] : chEndMs;
        const prevW = i > 0 ? estimateSpokenWeight(paraBlocks[i - 1].text) + 3.0 : 0;
        let sumW = prevW;
        for (let k = i; k < j; k++) {
          sumW += estimateSpokenWeight(paraBlocks[k].text) + (k < j - 1 ? 3.0 : 0);
        }
        if (sumW <= 0) sumW = 1;
        let acc = prevW;
        for (let k = i; k < j; k++) {
          starts[k] = Math.round(leftT + (rightT - leftT) * (acc / sumW));
          acc += estimateSpokenWeight(paraBlocks[k].text) + 3.0;
        }
        i = j;
      } else {
        i++;
      }
    }

    // Build final cue objects for every paragraph block in this section
    const out = [];
    for (let k = 0; k < paraBlocks.length; k++) {
      const sMs = Math.max(chStartMs, Number(starts[k]) || chStartMs);
      const nextMs =
        assigned[k] && assigned[k].endMs != null
          ? Number(assigned[k].endMs)
          : k + 1 < paraBlocks.length
            ? Number(starts[k + 1])
            : chEndMs;
      out.push({
        startMs: sMs,
        endMs: Math.max(sMs, nextMs || sMs),
        chapter: chapterCue ? chapterCue.chapter || chapterCue.heading || '' : '',
        heading: chapterCue ? chapterCue.heading || chapterCue.chapter || '' : '',
        preview: (assigned[k] && assigned[k].preview) || makePreview(paraBlocks[k].text),
        anchorLine: paraBlocks[k].startLine,
        endLine: paraBlocks[k].endLine,
        isParagraph: true,
      });
    }
    return out;
  }

  function renderChapterStrip(container, cues, title, onJump) {
    const nav = document.createElement('nav');
    nav.className = 'chapter-strip';
    nav.setAttribute('aria-label', title);

    const heading = document.createElement('p');
    heading.className = 'chapter-strip-title';
    heading.textContent = title;
    nav.appendChild(heading);

    const list = document.createElement('ul');
    list.className = 'chapter-list';
    const items = [];

    for (let i = 0; i < cues.length; i++) {
      const cue = cues[i];
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chapter-item-btn';
      btn.dataset.cueIndex = String(cue.index);
      btn.dataset.startMs = String(cue.startMs);

      const t = document.createElement('span');
      t.className = 'chapter-item-time';
      t.textContent = '▶ ' + formatTime(cue.startMs / 1000);

      const label = document.createElement('span');
      label.textContent = cue.chapter || cue.heading || ('章节 ' + (cue.index + 1));

      btn.appendChild(t);
      btn.appendChild(label);
      btn.addEventListener('click', function () {
        onJump(cue.startMs / 1000, cue);
      });

      li.appendChild(btn);
      list.appendChild(li);
      items.push({ cue: cue, button: btn, target: li, section: li, isParagraph: false });
    }

    nav.appendChild(list);
    container.appendChild(nav);
    return items;
  }

  /**
   * Render a lesson (Markdown, legacy MM:SS plain text, or chapter-only fallback)
   * safely into `container`. Returns the time-sorted list of rendered cue bindings.
   */
  function renderLesson(container, options) {
    const text = String(options.text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const courseMeta = options.courseMeta || null;
    const chapters = Array.isArray(options.chapters) ? options.chapters : [];
    const audioDurationMs = typeof options.audioDurationMs === 'number' && options.audioDurationMs > 0
      ? options.audioDurationMs
      : null;
    const onJump = options.onJump || function () {};
    const onAttachTranscript = options.onAttachTranscript || null;

    container.replaceChildren();

    // Case 1: No transcript text (plain MP3 or chapters-only MP3)
    if (!text.trim()) {
      const notice = document.createElement('div');
      notice.className = 'notice-card';
      const p1 = document.createElement('p');
      p1.textContent = chapters.length
        ? '这份 MP3 没有内置完整讲稿，但保留了音频章节。你可以直接点击下方章节收听，或补充打开对应的 .md / .txt 讲稿。'
        : '这份 MP3 没有内置讲稿。你可以直接收听上方音频，或补充打开对应的 .md / .txt 讲稿。';
      notice.appendChild(p1);
      if (onAttachTranscript) {
        const attachBtn = document.createElement('button');
        attachBtn.type = 'button';
        attachBtn.className = 'secondary-action';
        attachBtn.textContent = '补充打开讲稿 (.md / .txt)';
        attachBtn.addEventListener('click', onAttachTranscript);
        notice.appendChild(attachBtn);
      }
      container.appendChild(notice);

      if (chapters.length) {
        const stripCues = chapters.map(function (ch, idx) {
          return {
            index: idx,
            startMs: ch.startMs,
            endMs: ch.endMs,
            chapter: ch.title || ('章节 ' + (idx + 1)),
            heading: ch.title || null,
            anchorLine: null,
            isParagraph: false,
          };
        });
        return renderChapterStrip(container, stripCues, '音频章节', onJump);
      }
      return [];
    }

    // Case 2: Legacy MM:SS plain text without TXXX metadata
    if (!courseMeta && looksLikeLegacyTimestampText(text)) {
      return renderLegacyText(container, text, onJump, audioDurationMs);
    }

    // Case 3: Rich Markdown Reading Script
    const lines = text.split('\n');
    let cues = [];
    if (courseMeta && Array.isArray(courseMeta.cues) && courseMeta.cues.length > 0) {
      cues = courseMeta.cues.map(function (c, i) {
        return {
          index: typeof c.index === 'number' ? c.index : i,
          startMs: Number(c.startMs) || 0,
          endMs: c.endMs != null ? Number(c.endMs) : null,
          chapter: c.chapter || '',
          heading: c.heading || null,
          anchorLine: typeof c.anchorLine === 'number' ? c.anchorLine : null,
        };
      });
    } else if (chapters.length > 0) {
      cues = matchChaptersToHeadings(chapters, lines);
    }

    // Infer missing chapter endMs from subsequent chapters or total audio duration
    for (let i = 0; i < cues.length; i++) {
      if (cues[i].endMs == null || cues[i].endMs <= cues[i].startMs) {
        if (i + 1 < cues.length && cues[i + 1].startMs > cues[i].startMs) {
          cues[i].endMs = cues[i + 1].startMs;
        } else if (audioDurationMs && audioDurationMs > cues[i].startMs) {
          cues[i].endMs = audioDurationMs;
        }
      }
    }

    const embeddedParaCues =
      courseMeta && Array.isArray(courseMeta.paragraphCues) && courseMeta.paragraphCues.length > 0
        ? courseMeta.paragraphCues
        : null;

    const measuredOnly = Boolean(embeddedParaCues && Number(courseMeta.v) >= 3);
    const textOnlyLines = new Set(measuredOnly && Array.isArray(courseMeta.textOnlyLines) ? courseMeta.textOnlyLines : []);

    const anchoredByLine = new Map();
    const unanchoredCues = [];
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (c.anchorLine && c.anchorLine >= 1 && c.anchorLine <= lines.length) {
        if (!anchoredByLine.has(c.anchorLine)) {
          anchoredByLine.set(c.anchorLine, [c]);
        } else {
          anchoredByLine.get(c.anchorLine).push(c);
        }
      } else {
        unanchoredCues.push(c);
      }
    }

    const renderedCues = [];
    if (unanchoredCues.length > 0) {
      const stripTitle = anchoredByLine.size > 0 ? '其他音频章节' : '音频章节';
      const stripItems = renderChapterStrip(container, unanchoredCues, stripTitle, onJump);
      for (let i = 0; i < stripItems.length; i++) renderedCues.push(stripItems[i]);
    }

    const splitSet = new Set([1]);
    anchoredByLine.forEach(function (_, lineNo) {
      splitSet.add(lineNo);
    });

    const headings = extractMarkdownHeadings(lines);
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i];
      if (measuredOnly) {
        if (!textOnlyLines.has(h.lineNo)) continue;
        splitSet.add(h.lineNo);
        const after = headings.slice(i + 1).find(function (x) { return x.level <= h.level; });
        if (after) splitSet.add(after.lineNo);
      } else if (!anchoredByLine.has(h.lineNo) && isQuizHeading(h.raw)) {
        splitSet.add(h.lineNo);
      }
    }

    const splitLines = Array.from(splitSet).sort(function (a, b) { return a - b; });
    const hasSpokenChapters = anchoredByLine.size > 0;

    for (let s = 0; s < splitLines.length; s++) {
      const startLine = splitLines[s];
      const nextStart = s + 1 < splitLines.length ? splitLines[s + 1] : lines.length + 1;
      const sliceLines = lines.slice(startLine - 1, nextStart - 1);
      if (!sliceLines.join('\n').trim()) continue;

      while (
        sliceLines.length &&
        (!sliceLines[sliceLines.length - 1].trim() ||
          /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(sliceLines[sliceLines.length - 1]))
      ) {
        sliceLines.pop();
      }
      if (!sliceLines.join('\n').trim()) continue;

      const section = document.createElement('section');
      section.className = 'lesson-section';

      const lineCues = anchoredByLine.get(startLine) || [];
      const firstLineHead = sliceLines[0].match(/^(#{1,4})[ \t]+(.+?)\s*#*\s*$/);
      const isTextOnlyQuiz = measuredOnly
        ? textOnlyLines.has(startLine)
        : lineCues.length === 0 && firstLineHead && isQuizHeading(firstLineHead[2]);

      const shouldCollectParas =
        !isTextOnlyQuiz &&
        (measuredOnly || lineCues.length > 0 || (!hasSpokenChapters && audioDurationMs && audioDurationMs > 3000));

      const rendered = renderSectionBlocks(section, sliceLines, startLine, shouldCollectParas);
      const paraBlocks = rendered.paraBlocks;

      if (isTextOnlyQuiz) {
        section.classList.add('quiz-section');
        const cueRow = document.createElement('div');
        cueRow.className = 'cue-row';
        const tag = document.createElement('span');
        tag.className = 'text-only-tag';
        tag.textContent = '仅文字';
        cueRow.appendChild(tag);
        section.insertBefore(cueRow, section.firstChild);
      } else if (lineCues.length > 0 || measuredOnly) {
        const primaryCue = lineCues[0] || null;
        const fallbackEndMs =
          primaryCue && primaryCue.endMs != null && primaryCue.endMs > primaryCue.startMs
            ? primaryCue.endMs
            : audioDurationMs;

        const paraCueList = assignSectionParagraphCues(
          paraBlocks,
          primaryCue,
          embeddedParaCues,
          startLine,
          startLine + sliceLines.length - 1,
          fallbackEndMs,
          measuredOnly
        );
        const firstCue = paraCueList.find(Boolean);

        // Show chapter heading pill when there are no paragraphs, multiple chapter cues on this line,
        // or when the chapter starts with a spoken heading intro (>= 1.5s before paragraph 1).
        const hasDistinctChapterIntro = Boolean(primaryCue) && (
          !firstCue ||
          lineCues.length > 1 ||
          firstCue.startMs - primaryCue.startMs >= 1500);

        if (hasDistinctChapterIntro) {
          const cueRow = document.createElement('div');
          cueRow.className = 'cue-row';
          for (let k = 0; k < lineCues.length; k++) {
            const cObj = Object.assign({}, lineCues[k], {
              index: renderedCues.length,
              isParagraph: false,
            });
            const btn = makeCueButton(cObj, onJump, false);
            cueRow.appendChild(btn);
            renderedCues.push({
              cue: cObj,
              button: btn,
              target: rendered.firstHeadingEl || cueRow,
              section: section,
              isParagraph: false,
            });
          }
          section.insertBefore(cueRow, section.firstChild);
        }

        for (let k = 0; k < paraBlocks.length; k++) {
          if (!paraCueList[k]) continue;
          const pCue = Object.assign({}, paraCueList[k], { index: renderedCues.length });
          const btn = attachParaCueButton(paraBlocks[k], pCue, onJump);
          renderedCues.push({
            cue: pCue,
            button: btn,
            target: paraBlocks[k].element,
            section: section,
            isParagraph: true,
          });
        }
      } else if (shouldCollectParas && paraBlocks.length > 0 && audioDurationMs) {
        // Fallback for external Markdown opened with a plain chapterless MP3
        const syntheticChapter = { index: 0, startMs: 0, endMs: audioDurationMs, chapter: '', heading: '' };
        const paraCueList = assignSectionParagraphCues(
          paraBlocks,
          syntheticChapter,
          null,
          startLine,
          startLine + sliceLines.length - 1,
          audioDurationMs
        );
        for (let k = 0; k < paraBlocks.length; k++) {
          const pCue = Object.assign({}, paraCueList[k], { index: renderedCues.length });
          const btn = attachParaCueButton(paraBlocks[k], pCue, onJump);
          renderedCues.push({
            cue: pCue,
            button: btn,
            target: paraBlocks[k].element,
            section: section,
            isParagraph: true,
          });
        }
      }

      container.appendChild(section);
    }

    renderedCues.sort(function (a, b) {
      if (a.cue.startMs !== b.cue.startMs) return a.cue.startMs - b.cue.startMs;
      // If a chapter cue and paragraph cue share the same timestamp, paragraph cue comes second (wins active highlight)
      return (a.isParagraph ? 1 : 0) - (b.isParagraph ? 1 : 0);
    });
    for (let i = 0; i < renderedCues.length; i++) {
      renderedCues[i].cue.index = i;
      renderedCues[i].button.dataset.cueIndex = String(i);
    }
    return renderedCues;
  }

  global.CoursePlayer = global.CoursePlayer || {};
  global.CoursePlayer.Markdown = {
    formatTime: formatTime,
    renderLesson: renderLesson,
  };
})(window);
