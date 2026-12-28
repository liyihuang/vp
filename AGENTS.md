# AGENTS.md

## 曲库（`sightsing/songs/`）规范

- **段落标记（`<rehearsal>`）**：导入或更新曲库中的 `.musicxml` 时，应包含清晰的曲式段落标记（如 `前奏`、`主歌`、`导歌`、`副歌`、`间奏`、`桥段`、`结尾`、`尾奏` 等），以便视唱页面按段落展示和跳转。
- **有谱么（yopu.co）转换检查**：
  - `tools/yopu.js` 仅会从源 HTML `<svg>` 中带有 `section` 类名（如 `nier-section-*`）的文本提取 `<rehearsal>`。
  - 转换完成后务必检查生成的 `.musicxml` 是否包含 `<rehearsal>` 标记；如果源文件本身没有标注段落（常见于部分吉他弹唱谱），应提醒用户，优先换用带段落标记的版本（如尤克里里弹唱谱、钢琴谱），或在确认后手动补齐。
  - 转换后按 `.claude/skills/yopu-check/SKILL.md` 跑 `check.py` 做自动核对与对照图验证。
- 新增曲目时同步更新 `sightsing/songs/index.json`。
