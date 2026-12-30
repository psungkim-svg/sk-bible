import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { morphLong, wordKo, type GLex, type GWord } from './gntData';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const BUILD_TIME = new Date().toISOString();

/*
  모든 파일이 폴더 없이 한 곳에 있어도 동작하도록,
  성경 본문(nkrv.json)과 아이콘(png)을 빌드 결과(dist)의 data/, icons/ 폴더로 복사합니다.
*/
const ASSETS: Record<string, string> = {
  'data/nkrv.json': 'nkrv.json',
  'data/xref.json': 'xref.json',
  'data/geo.json': 'geo.json',     // 지도·인물 (Theographic CC BY-SA, Natural Earth)
  'data/dict.json': 'dict.json',
  'data/mp-label.json': 'mp/pilot2/levels.json',   // v1.10 지명(오늘날 이름)·단위·옛 말 사전 (앱 안에 · 인터넷 없이)
  'sw-extra.js': 'sw-extra.js',   // 서비스 워커 덧붙임 (업데이트 버튼)   // 관련 구절 (OpenBible.info, CC BY)
  'icons/icon-192.png': 'icon-192.png',
  'icons/icon-512.png': 'icon-512.png',
  'icons/maskable-512.png': 'maskable-512.png',
  'icons/apple-touch-icon.png': 'apple-touch-icon.png',
  'icons/favicon.png': 'favicon.png',
};
// 원어 자료 (구약·신약 원어 단어 자료 · 필요할 때만 내려받음)
for (let i = 1; i <= 9; i++) { ASSETS[`data/orig-${i}.json`] = `orig-${i}.json`; }
// 번역 비교 (새번역, 인터넷 될 때만 받음 · BSB는 helloao에서)
for (let i = 1; i <= 6; i++) { ASSETS[`data/tr-new-${i}.json`] = `tr-new-${i}.json`; }

function flatAssets(): Plugin {
  return {
    name: 'sk-flat-assets',
    // 개발 서버용
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || '').split('?')[0].replace(/^\//, '');
        const file = ASSETS[url];
        if (!file) return next();
        res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'image/png');
        fs.createReadStream(file).pipe(res);
      });
    },
    // 빌드용
    generateBundle() {
      for (const [out, src] of Object.entries(ASSETS)) {
        this.emitFile({ type: 'asset', fileName: out, source: fs.readFileSync(src) });
      }
      // v1.3.11 서버의 "말씀 속으로 미리 만들기"가 읽는 책별 본문 (폰에는 받지 않음)
      const bible = JSON.parse(fs.readFileSync('nkrv.json', 'utf8'));
      bible.forEach((bk: unknown, i: number) => this.emitFile({ type: 'asset', fileName: `data/kb/${i}.json`, source: JSON.stringify(bk) }));
      // v2.1.1 서버의 "📍 단락 배경 미리 만들기"가 읽는 소제목 (앱은 kheads.json 을 코드 안에 가지고 있음)
      this.emitFile({ type: 'asset', fileName: 'data/kheads.json', source: fs.readFileSync('kheads.json') });
      // v1.3.14 📜 원문 해석 (신약 헬라어 · STEP Bible CC BY 4.0) — gnt.json.gz 를 풀어 책마다 · 사전 · 영어 뜻풀이로 나눔 (폰에 미리 받아 둠)
      const gnt = JSON.parse(zlib.gunzipSync(fs.readFileSync('gnt.json.gz')).toString('utf8'));
      for (const [b, chs] of Object.entries(gnt.books)) this.emitFile({ type: 'asset', fileName: `data/gnt/${b}.json`, source: JSON.stringify(chs) });
      this.emitFile({ type: 'asset', fileName: 'data/gnt/lex.json', source: JSON.stringify(gnt.lex) });
      // v1.3.15 서버가 직역 · 원문 설명을 미리 만들 때 읽는 장별 자료 (폰에는 받지 않음)
      //   v: 절마다 낱말 [헬라어, 한국어 뜻, 문법(한국어), 표시, 낱말번호] · lx: 낱말번호 → [원형, 번호, 영어 뜻, 사전 설명 앞부분]
      for (const [b, chs] of Object.entries(gnt.books as Record<string, string[][]>)) {
        chs.forEach((vs, ci) => {
          const lx: Record<number, [string, string, string, string]> = {};
          const v = vs.map(line => line.split(' ').filter(Boolean).map(w => {
            const [g, li36, m, f = ''] = w.split('|');
            const li = parseInt(li36, 36), e = gnt.lex[li] as GLex;
            if (!m.startsWith('T-') && !lx[li]) lx[li] = [e[1], e[0], e[6], String(gnt.defs[li] || '').replace(/\s+/g, ' ').slice(0, 420)];
            return [g, m.startsWith('T-') ? '관사' : wordKo({ g, li, m, f: f as GWord['f'], alt: '' }, e).ko, morphLong(m), f, li];
          }));
          this.emitFile({ type: 'asset', fileName: `data/gntw/${b}/${ci + 1}.json`, source: JSON.stringify({ v, lx }) });
        });
      }
      for (let i = 0; i * 600 < gnt.defs.length; i++) this.emitFile({ type: 'asset', fileName: `data/gnt/def/${i}.json`, source: JSON.stringify(gnt.defs.slice(i * 600, i * 600 + 600)) });
      // 설정 화면에서 "최신 버전"을 확인할 때 쓰는 파일
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: pkg.version, buildTime: BUILD_TIME }) });
    },
  };
}

export default defineConfig({
  publicDir: false,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_TIME__: JSON.stringify(BUILD_TIME),
  },
  server: { host: '0.0.0.0', allowedHosts: true },
  preview: { host: '0.0.0.0', allowedHosts: true },
  plugins: [
    react(),
    flatAssets(),
    VitePWA({
      registerType: 'prompt', // 새 버전이 있으면 버튼을 보여 주고, 누르면 업데이트
      manifest: {
        id: '/',
        name: 'SK-성경',
        short_name: 'SK-성경',
        description: 'SK-성경 · 개역개정 개인용 성경 (오프라인)',
        lang: 'ko',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#faf6ee',
        theme_color: '#7a2e2e',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,json}'],
        globIgnores: ['version.json', 'data/mp-label.json', 'data/orig-*.json', 'data/tr-*.json', 'data/kb/*.json', 'data/kheads.json', 'data/gnt/**', 'data/gntw/**', 'sw-extra.js'],
        // v1.3.15: 원문 자료(약 11MB)는 미리 받지 않고, 처음 볼 때 받아서 폰에 저장 (업데이트가 빨리 끝나도록)
        runtimeCaching: [{
          urlPattern: ({ url }) => url.pathname.startsWith('/data/gnt/') || url.pathname.startsWith('/data/gntw/') || url.pathname.startsWith('/data/orig-'),
          handler: 'CacheFirst',
          options: { cacheName: 'sk-gnt-v1', expiration: { maxEntries: 400 } }
        }],
        importScripts: ['/sw-extra.js'],
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        navigateFallback: '/index.html'
      }
    })
  ]
});
