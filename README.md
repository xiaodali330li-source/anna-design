# Anna Design

设计工作台与 Chrome 扩展「Anna 素材收藏」。插件将采集的图片发送到最近使用的设计稿，显示在左侧「样式 → 收藏」；点击缩略图才会添加到画布。

## 本地试用

安装 Node.js 和 pnpm 后，在仓库根目录执行：

```sh
cd anna-design
pnpm install --frozen-lockfile
pnpm dev
```

在 Chrome 打开终端显示的 localhost 地址，保持工作台开启。进入 `chrome://extensions`，开启开发者模式，加载仓库中的 `ttad-collector-extension` 文件夹。回到工作台并刷新一次，再从其他网页右键采集图片。

工作台的独立预览可测试收藏和画布交互；云端保存、模型生成等功能需要兼容的 Anna 宿主和相应权限。`pnpm build` 可重新生成工作台的 `bundle/`。

## 目录

- `anna-design/`：React 工作台、运行资源及项目构建配置。
- `ttad-collector-extension/`：Anna 素材收藏 0.5.0，使用 Chrome Manifest V3。
- `anna-inpaint-service/`：可选擦除服务；不影响浏览器采集测试。

工作台原有许可证保留在 `anna-design/LICENSE`。扩展复用部分的代码和图标需在对外分发前另行核实授权。
