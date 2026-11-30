'use strict';

// Vercel entry point. Files in api/ are routed by their own path, so a
// catch-all file sits behind every /api/... request and the app still sees the
// path the visitor asked for. server.js does the rest, unchanged.

const app = require('../server');

// Vercel hands the matched segments over in req.query under the file's name.
const SEGMENTS = ['...path', 'path', 'slug'];

function fromUrl(raw) {
  const mark = raw.indexOf('?');
  return new URLSearchParams(mark === -1 ? '' : raw.slice(mark + 1));
}

function requestedPath(req, query) {
  for (const key of SEGMENTS) {
    const value = query[key];
    if (!value) continue;
    const parts = Array.isArray(value) ? value : String(value).split('/');
    const clean = parts.map((part) => String(part)).filter(Boolean);
    if (clean.length) return '/api/' + clean.join('/');
  }
  return null;
}

module.exports = (req, res) => {
  const raw = String(req.url || '/');
  const query = req.query && typeof req.query === 'object' ? req.query : {};
  const search = fromUrl(raw);
  let asked = requestedPath(req, query);

  // If the path came through the route, the visitor's own parameters may only
  // be on req.query, so they are copied over before the app reads the request.
  if (asked && Object.keys(query).length && !search.toString()) {
    for (const [key, value] of Object.entries(query)) {
      if (SEGMENTS.includes(key)) continue;
      if (Array.isArray(value)) value.forEach((item) => search.append(key, String(item)));
      else if (value !== undefined && value !== null) search.set(key, String(value));
    }
  }

  for (const key of SEGMENTS) search.delete(key);
  if (!asked) asked = raw.split('?')[0];

  const rest = search.toString();
  req.url = asked + (rest ? '?' + rest : '');
  return app(req, res);
};

