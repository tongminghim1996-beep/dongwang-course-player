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
    return /(?:^|\b)quiz\b|课后测验|随堂测验|测验题|练习题|仅文字|不进音频/i.test(String(text || ''));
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

  function makeCueButton(cue, onJump) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cue';
    btn.dataset.cueIndex = String(cue.index);
    btn.dataset.startMs = String(cue.startMs);
    const labelTime = formatTime(cue.startMs / 1000);
    btn.textContent = '▶  ' + labelTime;
    btn.setAttribute('aria-label', '从 ' + (cue.heading || cue.chapter || labelTime) + ' (' + labelTime + ') 开始播放');
    btn.addEventListener('click', function () {
      onJump(cue.startMs / 1000, cue);
    });
    return btn;
  }

  function renderLegacyText(container, text, onJump) {
    const renderedCues = [];
    const parts = text.trim().split(/\r?\n\s*\n/);
    let section = document.createElement('section');
    section.className = 'lesson-section';
    container.appendChild(section);
    let firstHeadingUsed = false;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i].trim();
      if (!part) continue;
      const m = part.match(/^(?:(?:(\d+):)?(\d+):(\d{2})|Quiz)[ \t\u3000]+([^\n]+)$/);
      if (m) {
        if (section.childElementCount > 0) {
          section = document.createElement('section');
          section.className = 'lesson-section';
          container.appendChild(section);
        }
        const cueRow = document.createElement('div');
        cueRow.className = 'cue-row';
        const title = m[4].trim();

        if (m[2] !== undefined) {
          const hrs = m[1] ? Number(m[1]) : 0;
          const mins = Number(m[2]);
          const secs = Number(m[3]);
          const startMs = (hrs * 3600 + mins * 60 + secs) * 1000;
          const cue = {
            index: renderedCues.length,
            startMs: startMs,
            endMs: null,
            chapter: title,
            heading: title,
            anchorLine: null,
          };
          const btn = makeCueButton(cue, onJump);
          cueRow.appendChild(btn);
          renderedCues.push({ cue: cue, button: btn, section: section });
        } else {
          const tag = document.createElement('span');
          tag.className = 'text-only-tag';
          tag.textContent = '仅文字';
          cueRow.appendChild(tag);
        }

        const heading = document.createElement(firstHeadingUsed ? 'h2' : 'h1');
        firstHeadingUsed = true;
        heading.textContent = title;
        section.appendChild(cueRow);
        section.appendChild(heading);
      } else {
        const p = document.createElement('p');
        p.style.whiteSpace = 'pre-wrap';
        p.textContent = part;
        section.appendChild(p);
      }
    }

    return renderedCues;
  }

  function renderBlockList(target, lines, startIdx, endIdx) {
    let i = startIdx;
    while (i < endIdx) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }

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
        const wrap = document.createElement('div');
        wrap.className = 'code-block';
        if (lang && lang.toLowerCase() !== 'text' && lang.toLowerCase() !== 'plain') {
          const badge = document.createElement('div');
          badge.className = 'code-lang';
          badge.textContent = lang;
          wrap.appendChild(badge);
        }
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = codeLines.join('\n');
        pre.appendChild(code);
        wrap.appendChild(pre);
        target.appendChild(wrap);
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        target.appendChild(document.createElement('hr'));
        i++;
        continue;
      }

      // Heading
      const headMatch = line.match(/^(#{1,4})[ \t]+(.+?)\s*#*\s*$/);
      if (headMatch) {
        const h = document.createElement('h' + headMatch[1].length);
        appendInline(h, headMatch[2].trim());
        target.appendChild(h);
        i++;
        continue;
      }

      // Blockquote (supports nested Markdown like headings, paragraphs, bold)
      if (/^\s*>\s?/.test(line)) {
        const quoteLines = [];
        while (i < endIdx && (/^\s*>\s?/.test(lines[i]) || (lines[i].trim() && quoteLines.length && !/^\s*(?:#|```|~~~|[-*+]\s|\d+\.\s)/.test(lines[i])))) {
          if (/^\s*>\s?/.test(lines[i])) {
            quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          } else {
            break;
          }
          i++;
        }
        const bq = document.createElement('blockquote');
        renderBlockList(bq, quoteLines, 0, quoteLines.length);
        target.appendChild(bq);
        continue;
      }

      // GFM Table
      if (line.indexOf('|') !== -1 && i + 1 < endIdx && isTableDivider(lines[i + 1])) {
        const headers = splitTableRow(line);
        i += 2;
        const rows = [];
        while (i < endIdx && lines[i].trim() && lines[i].indexOf('|') !== -1) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        const wrap = document.createElement('div');
        wrap.className = 'table-wrap';
        const table = document.createElement('table');
        const thead = document.createElement('thead');
        const headTr = document.createElement('tr');
        for (let c = 0; c < headers.length; c++) {
          const th = document.createElement('th');
          appendInline(th, headers[c]);
          headTr.appendChild(th);
        }
        thead.appendChild(headTr);
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        for (let r = 0; r < rows.length; r++) {
          const tr = document.createElement('tr');
          for (let c = 0; c < headers.length; c++) {
            const td = document.createElement('td');
            appendInline(td, rows[r][c] || '');
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        wrap.appendChild(table);
        target.appendChild(wrap);
        continue;
      }

      // Unordered list
      if (/^\s*[-*+][ \t]+/.test(line)) {
        const ul = document.createElement('ul');
        while (i < endIdx && /^\s*[-*+][ \t]+/.test(lines[i])) {
          const itemLines = [lines[i].replace(/^\s*[-*+][ \t]+/, '')];
          i++;
          while (i < endIdx && /^[ \t]{2,}\S/.test(lines[i]) && !/^\s*[-*+][ \t]+/.test(lines[i])) {
            itemLines.push(lines[i].trim());
            i++;
          }
          const li = document.createElement('li');
          appendInline(li, itemLines.join(' '));
          ul.appendChild(li);
        }
        target.appendChild(ul);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.[ \t]+/.test(line)) {
        const ol = document.createElement('ol');
        while (i < endIdx && /^\s*\d+\.[ \t]+/.test(lines[i])) {
          const itemLines = [lines[i].replace(/^\s*\d+\.[ \t]+/, '')];
          i++;
          while (i < endIdx && /^[ \t]{2,}\S/.test(lines[i]) && !/^\s*\d+\.[ \t]+/.test(lines[i])) {
            itemLines.push(lines[i].trim());
            i++;
          }
          const li = document.createElement('li');
          appendInline(li, itemLines.join(' '));
          ol.appendChild(li);
        }
        target.appendChild(ol);
        continue;
      }

      // Paragraph (stops on blank lines or block starters)
      const paraLines = [];
      while (i < endIdx && lines[i].trim()) {
        if (
          paraLines.length > 0 &&
          (/^\s*(?:`{3,}|~{3,})/.test(lines[i]) ||
            /^#{1,4}[ \t]+/.test(lines[i]) ||
            /^\s*>\s?/.test(lines[i]) ||
            /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i]) ||
            /^\s*[-*+][ \t]+/.test(lines[i]) ||
            /^\s*\d+\.[ \t]+/.test(lines[i]) ||
            (lines[i].indexOf('|') !== -1 && i + 1 < endIdx && isTableDivider(lines[i + 1])))
        ) {
          break;
        }
        paraLines.push(lines[i]);
        i++;
      }
      const p = document.createElement('p');
      for (let k = 0; k < paraLines.length; k++) {
        if (k > 0) p.appendChild(document.createElement('br'));
        appendInline(p, paraLines[k]);
      }
      target.appendChild(p);
    }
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
      items.push({ cue: cue, button: btn, section: li });
    }

    nav.appendChild(list);
    container.appendChild(nav);
    return items;
  }

  /**
   * Render a lesson (Markdown, legacy MM:SS plain text, or chapter-only fallback)
   * safely into `container`. Returns the list of rendered cue bindings.
   */
  function renderLesson(container, options) {
    const text = String(options.text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const courseMeta = options.courseMeta || null;
    const chapters = Array.isArray(options.chapters) ? options.chapters : [];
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
          };
        });
        return renderChapterStrip(container, stripCues, '音频章节', onJump);
      }
      return [];
    }

    // Case 2: Legacy MM:SS plain text without TXXX metadata
    if (!courseMeta && looksLikeLegacyTimestampText(text)) {
      return renderLegacyText(container, text, onJump);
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

    // Determine section split lines: anchored cue lines + standalone Quiz headings + top-level headings when no cues exist
    const splitSet = new Set([1]);
    anchoredByLine.forEach(function (_, lineNo) {
      splitSet.add(lineNo);
    });

    const headings = extractMarkdownHeadings(lines);
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i];
      if (!anchoredByLine.has(h.lineNo) && isQuizHeading(h.raw)) {
        splitSet.add(h.lineNo);
      }
    }

    const splitLines = Array.from(splitSet).sort(function (a, b) { return a - b; });

    for (let s = 0; s < splitLines.length; s++) {
      const startLine = splitLines[s];
      const nextStart = s + 1 < splitLines.length ? splitLines[s + 1] : lines.length + 1;
      const sliceLines = lines.slice(startLine - 1, nextStart - 1);
      if (!sliceLines.join('\n').trim()) continue;

      // Trim trailing standalone horizontal rule right before a new section divider
      while (sliceLines.length && /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(sliceLines[sliceLines.length - 1])) {
        sliceLines.pop();
      }
      if (!sliceLines.join('\n').trim()) continue;

      const section = document.createElement('section');
      section.className = 'lesson-section';

      const lineCues = anchoredByLine.get(startLine) || [];
      const firstLineHead = sliceLines[0].match(/^(#{1,4})[ \t]+(.+?)\s*#*\s*$/);
      const isTextOnlyQuiz = lineCues.length === 0 && firstLineHead && isQuizHeading(firstLineHead[2]);

      if (lineCues.length > 0) {
        const cueRow = document.createElement('div');
        cueRow.className = 'cue-row';
        for (let k = 0; k < lineCues.length; k++) {
          const btn = makeCueButton(lineCues[k], onJump);
          cueRow.appendChild(btn);
          renderedCues.push({ cue: lineCues[k], button: btn, section: section });
        }
        section.appendChild(cueRow);
      } else if (isTextOnlyQuiz) {
        section.classList.add('quiz-section');
        const cueRow = document.createElement('div');
        cueRow.className = 'cue-row';
        const tag = document.createElement('span');
        tag.className = 'text-only-tag';
        tag.textContent = '仅文字';
        cueRow.appendChild(tag);
        section.appendChild(cueRow);
      }

      renderBlockList(section, sliceLines, 0, sliceLines.length);
      container.appendChild(section);
    }

    renderedCues.sort(function (a, b) { return a.cue.startMs - b.cue.startMs; });
    return renderedCues;
  }

  global.CoursePlayer = global.CoursePlayer || {};
  global.CoursePlayer.Markdown = {
    formatTime: formatTime,
    renderLesson: renderLesson,
  };
})(window);
