# 局面文件样本

SpireAdvisor 1.9.0（MIT，提交 `e4e55d5`）用 `dump_frames` 存下来的那种文件，格式见主仓库的 `docs/plans/2026-12-24-live-commentary.md`。

**这些不是从游戏里存的**，是 2026-12-24 照它的 `server/spire/schema.py` 手工搭的，用它自己的 `frame_problems` 检查过，没有问题。角色是愚者，血上限 77，怪都是多尼斯异鸟。真实局面会有这里没有的东西（遗物效果、箭、更多牌），所以拿到真实记录后以真实的为准。

| 文件 | 局面 |
|---|---|
| `low-0` `low-1` `low-2` | 同一回合的三步：14 血，敌人打 16 |
| `healthy` | 70 血，敌人打 16 |
| `kill-0` `kill-1` | 敌人剩 12 / 6 血，要打 16 |
| `free` | 敌人不打 |
| `two` | 两只：12 血打 14，50 血打 4 |
| `end` | 只剩防御，敌人不打 |
| `map` | 40 血，左边精英，右边小怪 |
| `rest` | 40 血，火堆 |

`expected.json`：

- `rows`：每一行可做的事，顺序和文件里的一样。两只同名的怪用 `#1` `#2` 分开。没有中文名的牌写英文名，正好用来测「没学到名字」。
- `incoming` `hpLossNow` `blockReachable` `hpLossMin` `toKill` `reach`：该读出来的数。
- `answers`：真实权重 `FOOL-s44fr4-h15-v255133-ema.pt` 的回答，同名的加在一起。`now` 原样，`quiet` 敌人不打，`healthy` 我满血，`sturdy` 敌人满血。
- `byHp`：只改血量时的回答。
