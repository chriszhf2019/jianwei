# 见微 Genway · 微信小程序 WebView

小程序不再复制 Web 端功能，而是作为现有 Web 应用的移动入口。主页面 `pages/webview/webview` 通过微信原生 `web-view` 加载已部署的 Web 应用；另有 `pages/subscribe/subscribe` 承担订阅消息授权。

默认地址来自 [`utils/storage.js`](utils/storage.js) 中的 `API_BASE_URL`，当前为：

```text
https://new.velolabs.top
```

## 工作方式

```text
微信小程序
  └─ pages/webview/webview
       └─ <web-view src="https://new.velolabs.top">
            └─ 完整 Web 应用
                 ├─ 今日变化
                 ├─ 关注对象
                 ├─ 事件画布
                 ├─ 决策包
                 └─ Web 管理端
```

- 登录、Cookie、localStorage 和页面路由都在 WebView 内部工作。
- 小程序不传递 API Key，也不重复实现 Web 工作流。
- Web 页面需要同源提供前端和 `/api/*`，或由反向代理统一到同一域名。
- 页面通过 `bindmessage` 预留了简单消息桥，例如 Web 页面可发送 `{ type: 'copy', text: '...' }` 让小程序复制文本。
- 登录用户在微信内打开 Web 决策包时，可跳转到原生提醒页申请一次“复盘到期提醒”。

## 本地开发

1. 启动 Web 应用，例如 `http://127.0.0.1:3100`。
2. 在微信开发者工具中导入 `miniprogram/`。
3. 开发者工具 → 详情 → 本地设置 → 勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」。
4. 在开发者工具控制台运行：

```js
wx.setStorageSync('jianwei:web-app-url', 'http://127.0.0.1:3100')
```

5. 重新编译小程序。仅 `127.0.0.1` / `localhost` 可使用本地 HTTP；其他地址和正式环境必须使用 HTTPS。

也可以直接修改 [`utils/storage.js`](utils/storage.js) 中的 `API_BASE_URL`。

## 正式发布

1. Web 应用部署到已备案的 HTTPS 域名。
2. 微信公众平台 → 开发管理 → 开发设置 → 业务域名，添加 WebView 域名。
3. 按微信要求把校验文件放到 Web 根目录，完成域名归属验证。
4. 确认 Web 应用使用同源 `/api/*`，并且登录 Cookie 的 `SameSite`、HTTPS 和反向代理配置正确。
5. 真机检查登录、刷新、外部链接和网络错误提示。
6. 上传代码并提交审核。

上传前运行：

```bash
pnpm check:miniprogram
```

该检查会验证页面声明、JSON、JavaScript 语法、HTTPS 入口和包体积。

命令行预览与上传：

```bash
/Applications/wechatwebdevtools.app/Contents/MacOS/cli preview \
  --project ./miniprogram \
  --qr-format terminal

/Applications/wechatwebdevtools.app/Contents/MacOS/cli upload \
  --project ./miniprogram \
  --version 1.0.1 \
  --desc "优化 WebView 恢复、分享路径与错误兜底"
```

`1.0.1` 修复了从原生订阅页返回时 WebView 重复重载的问题，并使分享路径统一经过解码、长度和协议校验。

## 决策复盘提醒

小程序新增 `pages/subscribe/subscribe`，由 WebView 中的“微信提醒”按钮跳转。授权动作必须发生在用户点击原生按钮之后。

服务端需要配置：

```text
WECHAT_APP_ID=
WECHAT_APP_SECRET=
WECHAT_DECISION_TEMPLATE_ID=
WECHAT_TEMPLATE_TITLE_KEY=thing1
WECHAT_TEMPLATE_TIME_KEY=time2
WECHAT_TEMPLATE_NOTE_KEY=thing3
WECHAT_MINIPROGRAM_STATE=formal
```

在微信公众平台创建一次性订阅消息模板，并让模板字段与上述三个 key 对齐。服务端每 15 分钟检查一次到期决策包，通过微信 `subscribeMessage.send` 发送一次提醒。

一次性订阅的边界：

- 用户每次点击“开启到期提醒”通常只授权一次下发。
- 提醒发送成功后会消费本次授权；后续复盘需要再次授权。
- 用户拒绝、取消或在微信设置中关闭订阅后，服务端不会伪造发送成功。
- 微信开发者工具通常无法调试订阅弹窗，应使用真机验证。

## 注意事项

- `web-view` 的生产地址必须是 HTTPS，并加入微信「业务域名」。只加入 request 合法域名不够。
- 本地 `http://127.0.0.1` 仅适合开发者工具调试，真机不能依赖本机回环地址。
- iOS/Android WebView 的 Cookie 和会话行为可能不同，发布前必须在两端真机验证登录态。
- 如果 Web 应用部署在反代之后，必须正确转发 `Origin`、`Referer`、Cookie 和 TLS 头信息。
- 小程序仍以 WebView 为主；原生能力目前只包含订阅消息授权页，不包含离线阅读或微信登录换取 Web 会话。
