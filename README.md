# Course Player

A minimalist, local-only static web player for listening to audio lessons with embedded ID3v2 transcripts, chapter markers, and natural-paragraph timecodes.

- Fixed top audio player (play/pause, ±10s seek, progress scrubber, playback speed, font size, light/dark mode, and auto-scroll toggle).
- Paragraph-level clickable timecodes with active paragraph highlighting and smooth upper-middle auto-scrolling (automatically yields when you scroll manually, with one-tap resume).
- Backward compatible with chapter-only MP3s by automatically estimating paragraph cues client-side.
- 100% client-side in your browser (`File.slice()` metadata reads, strict CSP `connect-src 'none'`, nothing uploaded).
