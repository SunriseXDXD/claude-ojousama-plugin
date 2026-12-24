# Claude Ojousama 插件

给桌宠 [Claude Ojousama](https://github.com/SunriseXDXD/claude-ojousama) 用的插件。装上一个，她就多会一件事。

## 安装

打开她的面板 → 设置 → 插件，点「安装」。更新、关掉、删除也在那里。

插件是会在你电脑上运行的程序。安装前会逐条列出它要做什么，请看一眼。

## 有哪些插件

| | |
|---|---|
| [打个招呼](plugins/hello) `hello` | 最小的示例：打开时她挥挥手，说一句话 |

## 自己写一个

1. 复制 `plugins/hello`，改文件夹名和 `plugin.json`。
2. 设置 → 插件 → 自己写插件 →「从文件夹加载…」，选你的文件夹。之后改了代码，她会自己重开这个插件。
3. 插件能做的事都在 [docs/api.md](docs/api.md)。

```bash
npm test         # 测试（需要 Node 22.12 以上，没有要安装的依赖）
npm run check    # 检查每个 plugin.json 和语法
```

## 发布

1. 改了哪个插件，就改它 `plugin.json` 里的 `version`，然后提交。
2. 运行 `npm run index`，再提交 `index.json`。
3. 推送到 `main`。用户打开「插件」分页就能看到。

顺序不能反：`index.json` 记着插件所在的提交和每个文件的校验值，对不上的她不装。合并时不要压缩或变基（squash、rebase），否则 `index.json` 里的提交就找不到了；做了就重新运行一次 `npm run index`。
