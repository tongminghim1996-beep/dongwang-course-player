# Course Player

A minimalist, local-only static web player for listening to audio lessons with embedded ID3v2 transcripts and chapter cues.

- Fixed top audio player (play/pause, ±10s seek, progress scrubber, playback speed, font size, light/dark mode).
- Independent scrollable reading pane (reading position never shifts during audio controls or playback).
- 100% client-side in your browser (`File.slice()` metadata reads, strict CSP `connect-src 'none'`, nothing uploaded).
