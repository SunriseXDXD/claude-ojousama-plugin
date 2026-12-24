# 插件接口 v1

这是接口的正本。主程序（[claude-ojousama](https://github.com/SunriseXDXD/claude-ojousama)）只链接到这里。

一个插件是一个文件夹，最少两个文件：`plugin.json` 和它的 `main`。插件是普通的 Node 程序（CommonJS，Node 24），跑在自己的进程里，崩了、卡了都不影响她。**它不是沙箱**：插件能做任何 Node 程序能做的事，所以主程序只从这个仓库安装插件，并在安装前把 `does` 念给用户听。

她什么时候开口、多久一次、花不花 AI 额度，由主程序决定，插件绕不过去。插件只管说「发生了什么」。

## plugin.json

```json
{
  "id": "hello",
  "version": "0.1.0",
  "api": 1,
  "main": "main.js",
  "name": { "zh": "打个招呼", "en": "Say hello" },
  "description": { "zh": "……", "en": "……" },
  "does": { "zh": ["打开时挥挥手，说一句话"], "en": ["Waves and says a line when it starts"] },
  "platforms": ["win32", "darwin"],
  "links": ["https://example.com/"],
  "settings": [
    { "key": "greet", "type": "toggle", "default": true, "label": { "zh": "打开时打招呼", "en": "Say hello when it starts" } },
    { "key": "talk", "type": "select", "default": "normal", "label": { "zh": "话多话少", "en": "How chatty" },
      "options": [{ "value": "quiet", "label": { "zh": "安静", "en": "Quiet" } }, { "value": "normal", "label": { "zh": "正常", "en": "Normal" } }] }
  ],
  "commands": [{ "id": "play", "zh": "让她来打一局", "en": "Have her play a run" }]
}
```

| 字段 | |
|---|---|
| `id` | 和文件夹同名，`/^[a-z][a-z0-9-]{1,40}$/` |
| `version` | `x.y.z`。文件有改动就要改版本号，用户才收得到更新 |
| `api` | 用到的接口版本，现在是 `1`。比主程序新时，用户看到的是「先更新她」 |
| `main` | 包内的相对路径，用 `/` 分隔 |
| `name`、`description` | 中英文都要写 |
| `does` | 安装前逐条给用户看：读什么文件、连哪个网站、启动什么程序。照实写 |
| `platforms` | 可省略，省略就是都支持。`win32`、`darwin`、`linux` |
| `links` | 可省略。`pet.open` 只能打开以其中一项开头的地址；网址要写到域名后面的 `/` |
| `settings` | 可省略。只有 `toggle`（开关）和 `select`（选一个）两种 |
| `commands` | 可省略。用户在聊天里能叫她做的事 |

## main.js

```js
module.exports = {
  async start(pet) {}, // 10 秒内要完成；慢的事（下载、等游戏打开）放到 start 之后
  async stop() {},     // 3 秒内要完成，然后进程结束
}
```

- `start` 抛错、之后有没接住的异常，都算崩溃：等 1 秒、5 秒、30 秒各重开一次，10 分钟内第 4 次崩溃就停下，卡片上写明原因。
- `start` 超过 10 秒没完成，进程会被结束，不再重开。
- **退出主程序时不等插件**：`stop()` 会被调用，里面同步的部分会跑完，之后的异步操作大约只有 0.1 秒。要保存的东西平时就存好，别留到 `stop()`。
- 环境变量里名字带 `KEY`、`TOKEN`、`SECRET`、`PASSWORD` 的不会传进来。

## pet

返回值都是 Promise，除非另有说明。

### 说话和表情

**`pet.react({ anim, text, ttl, important })` → `'said' | 'face' | 'quiet'`**

做一个表情，说一句话，两样都可以单独给。返回实际发生了什么：说了、只做了表情、什么也没做。**说不了的话不会排队补说**，插件也不要自己重试：过了那一刻就没意思了。

- 开会、番茄钟专注、正在回答或提问、用户正在打字、拖着她、她躲起来时，不说话。安静时段照常。
- 两句话至少隔 6 秒，两个表情至少隔 3 秒。`important: true`（输赢这种时刻）不受 6 秒限制，10 分钟内最多 3 次。
- `text` 最多 80 字，`ttl`（毫秒）限在 2000–8000，不写就按字数算。
- 这些话不进聊天记录。
- `anim`：`idle typing thinking sleep error happy wave walk peek surprise look magnify stretch water read eat giggle point sit yawn sulk cheer shush music cry nap phone clean umbrella write relax confused shy dizzy angry laugh thumbsup sign gift squish run tumble dance pet magic`。不认识的名字会被忽略。

**`pet.choose({ text, buttons, ttl })` → `id | null`**

问一句，给最多 3 个按钮（`{ id, label }`，`label` 最多 16 字）。没点、超时、她现在不方便问，都是 `null`。`ttl` 限在 5–60 秒，默认 20 秒。

**`pet.comment({ topic, facts, maxAgeMs })` → `string | null`**

让 AI 内核用她的口气说一句，主程序直接说出来，返回说了什么。`topic` 是一句话（刚刚发生了什么），`facts` 是任意 JSON（最多约 1500 字）。会花用户的额度：每个插件至少隔 2 分钟，每小时最多 10 次。超过 `maxAgeMs`（默认 20 秒，最多 60 秒）还没说出来就丢掉。

### 陪用户做一件事

**`pet.context(text)`**：用户聊天时附上的背景，她就知道你们在做什么。最多 600 字，会标明是资料。`''` 清空。

**`pet.accompany({ processes, overlay })`**：正在陪用户用这几个程序（进程名，`.exe` 可写可不写）。它们在前台时，她不去看屏幕、不做小动作，省下额度；`overlay: true` 时它们全屏她也不躲。`pet.accompany(null)` 结束。

**`pet.running(processes)` → `boolean`**：这些程序有没有窗口开着。

**`pet.onCommand(fn)`**：用户在聊天里叫她做 `commands` 里的某件事，`fn(id)`。只有用户亲自说的才会触发。

### 设置里的卡片

**`pet.panel({ status, button, progress })`**（没有返回值）：一行状态（最多 200 字）、一个按钮 `{ id, label, disabled }`、一个进度条（0–1）。每次都给全，没写的就不显示。只有一个按钮：写用户下一步该做的那件事。

**`pet.onPanel(fn)`**：按钮被点了，`fn(id)`。

**`pet.settings`**、**`pet.onSettings(fn)`**：用户选的值 `{ greet: true }`，没选过的是默认值。改了之后 `pet.settings` 先更新，再调用 `fn(settings)`。

### 其他

| | |
|---|---|
| `pet.lang` | `'zh'` 或 `'en'`。给用户看的字都要有两种 |
| `pet.character`、`pet.onCharacter(fn)` | `{ id, name, me }`：现在是谁，她怎么称呼自己。`id` 是 `ojousama`、`dragon`、`whale` |
| `pet.dataDir` | 插件自己的可写目录。更新、删除插件都不会动它。别写进插件自己的文件夹：更新时整个换掉 |
| `pet.open(url)` | 打开链接，必须以 `links` 里的一项开头，否则报错 |
| `pet.fetch(url, init)` | 联网，和 `fetch` 一样，但跟着系统代理走 |
| `pet.log(...)`（没有返回值） | 写进插件的日志（卡片上的「看日志」），保留最近的 200 KB 左右 |

## 边写边试

设置 → 插件 → 自己写插件 →「从文件夹加载…」，选插件的文件夹（里面有 `plugin.json` 的那个）。她直接从那里运行，`.js`、`.json` 一改就重开。

测试用 `tools/fake-pet.js`：它记录每次调用，时间由测试推进。例子见 `plugins/hello/tests/`。

## 改接口

只加不改时，`api` 不变，写明「主程序 x.y 起」。改了已有的行为，`api` 加一，主程序同时支持旧的。
