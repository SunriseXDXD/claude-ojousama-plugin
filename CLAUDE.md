# Claude Ojousama 插件仓库

桌宠 [claude-ojousama](https://github.com/SunriseXDXD/claude-ojousama) 的插件。用户说中文，回复用中文，除非他写英文。

- 接口以 [docs/api.md](docs/api.md) 为准。要改接口，先改主程序，再改这份文档。
- 每个插件自成一体：只用自己文件夹里的文件和 Node 自带的模块，不引用主仓库、别的插件或 `tools/`（测试可以用 `tools/fake-pet.js`）。没有 npm 依赖。
- 她什么时候能开口、多久一次，由主程序决定。插件拿到 `'face'`、`'quiet'`、`null` 就算了，不重试、不排队。
- 给用户看的字都要有中文和英文。`does` 照实写。
- 插件改了就改它的 `version`，提交后运行 `npm run index`，再提交 `index.json`（工具读的是已提交的内容，不是工作区）。
- `tests/`、`node_modules`、`mods/**/*.cs` 不会发给用户。
- 先写测试。改完运行 `npm test` 和 `npm run check`。
