# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-16 · 为“Time Blocking Planner”生成一份待人工验收的改版预览；按添加任务、排计划、查看时间线的顺序整理工具，让等长时间呈现为等长视觉长度，编辑控件不改变时间比例，并保留指定功能、内容、数据、设置和现有改动。 — owner's words: "请将这份已准备的提案生成待验收的改版预览。按首次添加任务、排计划、查看时间线的顺序整理工具。等长的时间具有相同视觉长度，编辑控件不改变时间比例。保留现有日计划、固定事项、键盘和打印功能。桌面首屏突出当前唯一主操作，统一对齐、间距、层级与控件样式。兼顾宽屏、笔记本和手机，确保结果清晰可见。保留其他功能、原有数据、统计、登录、隐私说明、价格和套餐真实状态、SEO、已有改动与自动化设置。只预览，等人工验收后再上线。" — examples, not rules: 日计划; 固定事项; 键盘和打印功能; 宽屏、笔记本和手机 — why: 这是一项针对该站的改版与保留要求，并明确只预览，待人工验收后再上线。 (from owner)
- 2026-12-16 · 在本站生成预览但只到人工验收为止：不发布、不改动自动化，同时保持固定事项、键盘编辑、短任务、打印和计费切换可用，并保留SEO、用户数据、登录、分析、销售状态、价格和额度。 — owner's words: "只生成预览，等待人工验收，不发布，不调整自动化。" — examples, not rules: 固定事项; 键盘编辑; 短任务; 打印 — why: 运营者要求本轮只做预览并等待人工验收，其他功能和数据一概不动。 (from owner)
- 2026-12-16 · 打印模板页的链接保持在同一段落内，并用语义化的加粗（如strong）标出控件名称。 — owner's words: "打印模板页保持链接在同一段落内，用语义加粗展示控件名称。" — examples, not rules: 打印模板页 — why: 运营者指定打印模板页的排版方式。 (from owner)

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
- 2026-12-16 · QA keeps finding: route-1:jtbd-e2e-failed:tool-spec,print-day-plan:day-planner:tool-default-input-error:day-planner:the tool opens with tbstart, tbend filled but required tbdate, tasktitle, tbtaskduration empty, so the f — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_b4976f95-419-infra-qa)
- 2026-12-15 · 本站的 Home 首屏草稿已通过源码检查，但尚未经过浏览器渲染实测。 — why: 本轮 render_draft 返回 owner_browser_unavailable:cloud_browser_held；后续构建应优先补做桌面与手机的视觉和交互验收。 (from run_12690521-c75-design)

## Lessons
_(none yet)_
