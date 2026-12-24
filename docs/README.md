# docs：新手上手网页

这个目录是「纪实」的新手上手指南，做成一个可以直接用 GitHub Pages 发布的网页。

| 文件 | 作用 |
| --- | --- |
| `index.html` | 指南正文，样式和脚本都写在文件里；除了教程视频，没有外部依赖 |
| `images/` | 界面截图（WebP），文件名和 `index.html` 里的 `data-shot` 对应 |
| `.nojekyll` | 告诉 GitHub Pages 原样发布，不走 Jekyll |

## 怎么发布

在仓库的 Settings → Pages 里，Source 选 **Deploy from a branch**，分支选 `main`、目录选 `/docs`，保存后等一两分钟，网页地址是：

```text
https://git-yafaya.github.io/ST-YaKit-chat/
```

## 关于截图

截图由 `video/capture/docs.js` 自动拍摄：它会启动一个数据目录为空的 SillyTavern，装上本仓库**已提交**的纪实，建好示例聊天，再按指南的步骤操作一遍。聊天正文、角色名和润色结果都是示例文字，不读取本机酒馆的数据。

界面改版后，先提交代码，再重拍（约一分钟）：

```bash
cd video && npm install && npm run capture:docs -- ~/Sillytavern
```

图片尺寸和高亮框的位置会自动写回 `index.html` 的 `<figure data-shot>`，不要手动改这两处。新增一张图时，在 `docs.js` 里加一行 `shot('名字', …)`，网页里加对应的 `<figure>`。

## 关于教程视频

视频源码在 `video/`，成片放在单独的 `media` 分支（只有 `tutorial.mp4` 一个文件），网页通过 jsDelivr 播放，打不开时改用 GitHub 原始地址。不放进 `main`，是因为用户安装扩展时会下载整个主分支。

```bash
cd video && npm install && npm run capture:tutorial -- ~/Sillytavern && npm test && npm run render
```

成片输出到 `video/out/tutorial.mp4`，需要本机装有 ffmpeg。封面是 `images/tutorial.jpg`。jsDelivr 会缓存旧文件，更新视频时换一个文件名，并同步改 `index.html` 里的两个地址。

## 改内容时

- 功能说明要和仓库根目录的 `README.md` 对齐，术语保持一致。
- 这份指南面向零基础用户，按「任务」分节，一步一句话配一张图；不写实现细节。
