(function (root) {
  'use strict';

  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  const YOUTUBE_HOSTS = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtu.be',
    'www.youtu.be',
    'youtube-nocookie.com',
    'www.youtube-nocookie.com'
  ]);

  function extractYouTubeVideoId(input) {
    if (typeof input !== 'string') return null;
    const trimmed = input.trim();
    if (!trimmed) return null;

    let candidateStr = trimmed;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidateStr)) {
      if (/^(?:www\.|m\.|music\.)?(?:youtube(?:-nocookie)?\.com|youtu\.be)\//i.test(candidateStr)) {
        candidateStr = 'https://' + candidateStr;
      } else {
        return null;
      }
    }

    let parsed;
    try {
      parsed = new URL(candidateStr);
    } catch (_) {
      return null;
    }

    const host = parsed.hostname.toLowerCase();
    if (!YOUTUBE_HOSTS.has(host)) return null;

    let id = null;
    const path = parsed.pathname;

    if (host === 'youtu.be' || host === 'www.youtu.be') {
      const seg = path.replace(/^\/+/, '').split('/')[0];
      id = seg || null;
    } else if (path === '/watch' || path.startsWith('/watch/')) {
      id = parsed.searchParams.get('v');
    } else {
      const match = path.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
      if (match) {
        id = match[1];
      }
    }

    return id && VIDEO_ID_RE.test(id) ? id : null;
  }

  function isDirectAudioUrl(input) {
    if (typeof input !== 'string') return false;
    const trimmed = input.trim();
    if (!/^https?:\/\//i.test(trimmed)) return false;
    try {
      const parsed = new URL(trimmed);
      return /\.(?:mp3|wav|ogg|m4a|aac|flac|webm)$/i.test(parsed.pathname);
    } catch (_) {
      return false;
    }
  }

  function unescapeJsonString(raw) {
    try {
      return JSON.parse('"' + raw + '"');
    } catch (_) {
      return raw;
    }
  }

  function parseYouTubeSearchHtml(html) {
    if (typeof html !== 'string' || !html) return null;

    const rendererRe = /"videoRenderer":\s*\{"videoId":"([A-Za-z0-9_-]{11})"/g;
    const match = rendererRe.exec(html);
    if (match) {
      const videoId = match[1];
      const slice = html.slice(match.index, match.index + 2500);
      let title = null;
      const runsMatch = slice.match(/"title":\s*\{"runs":\s*\[\s*\{"text":\s*"((?:[^"\\]|\\.)*)"/);
      if (runsMatch) {
        title = unescapeJsonString(runsMatch[1]);
      } else {
        const simpleMatch = slice.match(/"title":\s*\{"simpleText":\s*"((?:[^"\\]|\\.)*)"/);
        if (simpleMatch) {
          title = unescapeJsonString(simpleMatch[1]);
        }
      }
      return { videoId, title };
    }

    const fallback = html.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
    if (fallback) {
      return { videoId: fallback[1], title: null };
    }

    return null;
  }

  function buildYouTubeThumb(videoId) {
    if (!videoId || !VIDEO_ID_RE.test(videoId)) return null;
    return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }

  const api = {
    extractYouTubeVideoId,
    isDirectAudioUrl,
    parseYouTubeSearchHtml,
    buildYouTubeThumb
  };

  root.LocoYouTubeUtils = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
