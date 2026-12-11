import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const miniRoot = join(root, 'miniprogram');
const webviewModule = { exports: {} };
vm.runInNewContext(readFileSync(join(miniRoot, 'utils/webview.js'), 'utf8'), {
  module: webviewModule,
  exports: webviewModule.exports,
});
const {
  buildSharePath,
  buildWebViewUrl,
  normalizeTargetPath,
  normalizeWebAppUrl,
} = webviewModule.exports;

function fail(message) {
  throw new Error(`[miniprogram] ${message}`);
}

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

const appJsonPath = join(miniRoot, 'app.json');
const appJson = JSON.parse(readFileSync(appJsonPath, 'utf8'));
for (const page of appJson.pages || []) {
  for (const extension of ['js', 'json', 'wxml', 'wxss']) {
    const path = join(miniRoot, `${page}.${extension}`);
    if (!existsSync(path)) fail(`页面缺少文件 ${relative(root, path)}`);
  }
}

if (!appJson.lazyCodeLoading) fail('app.json 未开启 lazyCodeLoading');
if (!Array.isArray(appJson.pages) || appJson.pages[0] !== 'pages/webview/webview') {
  fail('WebView 必须是首个页面');
}

const files = walk(miniRoot);
let packageBytes = 0;
for (const file of files) {
  packageBytes += statSync(file).size;
  if (file.endsWith('.json')) JSON.parse(readFileSync(file, 'utf8'));
  if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
}

assert.equal(normalizeWebAppUrl('https://new.velolabs.top/'), 'https://new.velolabs.top');
assert.throws(() => normalizeWebAppUrl('http://new.velolabs.top'));
assert.equal(normalizeWebAppUrl('http://127.0.0.1:3100/'), 'http://127.0.0.1:3100');
assert.equal(normalizeTargetPath('#/article/news-1'), 'article/news-1');
assert.equal(normalizeTargetPath('%2Farticle%2Fnews-1'), 'article/news-1');
assert.throws(() => normalizeTargetPath('javascript:alert(1)'));
assert.equal(
  buildWebViewUrl('https://new.velolabs.top', '/my-focus'),
  'https://new.velolabs.top/#/my-focus'
);
assert.equal(
  buildWebViewUrl('https://new.velolabs.top', '#/article/news-1'),
  'https://new.velolabs.top/#/article/news-1'
);
assert.equal(buildSharePath('/my-focus'), '/pages/webview/webview?target=my-focus');
assert.equal(
  buildSharePath('article/news 1'),
  '/pages/webview/webview?target=article%2Fnews%201'
);

const webviewPageSource = readFileSync(join(miniRoot, 'pages/webview/webview.js'), 'utf8');
if (!webviewPageSource.includes('this.data.baseUrl !== nextBaseUrl')) {
  fail('WebView 返回页面时会重复重载');
}

const limitBytes = 2 * 1024 * 1024;
if (packageBytes >= limitBytes) {
  fail(`包体积 ${packageBytes} 字节，超过主包 2 MB 限制`);
}

console.log(
  `[miniprogram] OK: ${appJson.pages.length} pages, ${files.length} files, ${(packageBytes / 1024).toFixed(1)} KB`
);
