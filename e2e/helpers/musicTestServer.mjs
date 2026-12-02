import process from 'node:process';
import { URL } from 'node:url';
import { createServer, preview } from 'vite';

const tracks = new Set();
function observeAudio(server) {
  server.middlewares.use((request, response, next) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/__music-test/requests') {
      if (request.method === 'POST') tracks.clear();
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify([...tracks]));
      return;
    }
    if (url.pathname.endsWith('.mp3') && !url.searchParams.has('import')) tracks.add(url.pathname);
    next();
  });
}

// WebKit's native media pipeline can fetch ranges without a Playwright request event.
const options = { host: '127.0.0.1', port: 5174, strictPort: true };
const plugins = [{ name: 'observe-music-http', configureServer: observeAudio, configurePreviewServer: observeAudio }];
if (process.env.MUSIC_PRODUCTION) await preview({ preview: options, plugins });
else await (await createServer({ server: options, plugins })).listen();
