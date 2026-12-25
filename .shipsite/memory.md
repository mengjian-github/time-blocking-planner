# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-23 · 已同意替换卡片所指的线上版本，该选择仅适用于本次部署，上线结果以「进度」为准。 — owner's words: "已同意替换卡片所指的线上版本。这个选择只适用于该次部署，上线结果请看「进度」。" — examples, not rules: 卡片所指的线上版本; 本次部署; 进度 — why: 这是针对本站在当前这轮部署中的具体决定，不是对所有站点的通用规则。 (from owner)
- 2026-12-16 · 为“Time Blocking Planner”生成一份待人工验收的改版预览；按添加任务、排计划、查看时间线的顺序整理工具，让等长时间呈现为等长视觉长度，编辑控件不改变时间比例，并保留指定功能、内容、数据、设置和现有改动。 — owner's words: "请将这份已准备的提案生成待验收的改版预览。按首次添加任务、排计划、查看时间线的顺序整理工具。等长的时间具有相同视觉长度，编辑控件不改变时间比例。保留现有日计划、固定事项、键盘和打印功能。桌面首屏突出当前唯一主操作，统一对齐、间距、层级与控件样式。兼顾宽屏、笔记本和手机，确保结果清晰可见。保留其他功能、原有数据、统计、登录、隐私说明、价格和套餐真实状态、SEO、已有改动与自动化设置。只预览，等人工验收后再上线。" — examples, not rules: 日计划; 固定事项; 键盘和打印功能; 宽屏、笔记本和手机 — why: 这是一项针对该站的改版与保留要求，并明确只预览，待人工验收后再上线。 (from owner)
- 2026-12-16 · 在本站生成预览但只到人工验收为止：不发布、不改动自动化，同时保持固定事项、键盘编辑、短任务、打印和计费切换可用，并保留SEO、用户数据、登录、分析、销售状态、价格和额度。 — owner's words: "只生成预览，等待人工验收，不发布，不调整自动化。" — examples, not rules: 固定事项; 键盘编辑; 短任务; 打印 — why: 运营者要求本轮只做预览并等待人工验收，其他功能和数据一概不动。 (from owner)
- 2026-12-16 · 打印模板页的链接保持在同一段落内，并用语义化的加粗（如strong）标出控件名称。 — owner's words: "打印模板页保持链接在同一段落内，用语义加粗展示控件名称。" — examples, not rules: 打印模板页 — why: 运营者指定打印模板页的排版方式。 (from owner)

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
- 2026-12-24 · 2026-12-24 19:56 UTC 复查：构建与质检均已完成，但最新发布仍在预览托管隔离核验失败（preview_isolation_unverified），线上版本未变；按既定方针不重试、不重复派发增长页，保留每小时复查，strat-2026-12-22-960ce153 / 46065e9d / 91e59ecc 继续暂缓。 — why: 平台预览托管问题未解除，避免覆盖线上或重复排队。 (from dijiang:turn_8af0af6080794eca98b4)
- 2026-12-24 · 发布保护复查 2026-12-24 15:56：production_changed_outside / live_source_unconfirmed 已连续一日未再出现，视为已解除；但最新构建仍被 preview_isolation_unverified 卡住（infra 预览隔离未验证），Shipsite 团队正在跟进，故不重试、不覆盖线上。strat-2026-12-22-960ce153、strat-2026-12-22-46 — why: 通道仍被预览托管问题阻塞，需待团队解除后再推进增长页。 (from dijiang:turn_1bcc109d4f41418d9307)
- 2026-12-24 · 2026-12-24：连续三次构建在前端/质检完成后于预览托管阶段失败（preview_isolation_unverified），发布被阻塞，strat-960ce153 / 91e59ecc / 46065e9d 三项增长改动排队未上线；已安排 2 小时复查，不重试失败构建。 — why: 记录发布阻塞原因与等待中的增长改动，避免重复重试或误判未开工。 (from dijiang:turn_8cd5d65de0fa4422a5b2)
- 2026-12-24 · 2026-12-24 11:30 UTC 复查：发布保护仍未解除——12-23 发布失败原因为生产绑定未核验（production_database_unverified / missing_pin），当日三次构建均停在预览隔离未核验，Shipsite 团队已接手；因此三张增长卡（strat-2026-12-22-960ce153 /what-is-time-blocking、46065e9d 首页 time blocking onli — why: 避免在托管绑定未核验时反复构建或覆盖线上版本；保护解除后需人工按简报重启三张卡。 (from dijiang:turn_b798c762ae03497dbb4b)
- 2026-12-24 · 2026-12-24 06:11 UTC 复查：预览发布与正式托管仍卡在平台侧（preview_isolation_unverified / production_database_unverified missing_pin），平台团队已接手；按既定方针不重试覆盖、不重复派发增长页，每小时自动复查继续（既有的 6 个定时复查仍在排队，未新增）。 — why: 保留每小时复查节奏并避免重复派发，等待平台修复后再核对三个增长页承接情况。 (from dijiang:turn_6a6189d226b4494ea76e)
- 2026-12-22 · 发布保护仍未解除：23:00 复查时最新一次构建仍因「无法确认会保留最新修改」停止，线上版本保持不变，未重试。已每 2 小时复查，解除且通道空闲后推进暂缓的 /what-is-time-blocking 指南页、首页 time blocking online 补节和 /time-blocking-method 指南页。 — why: 自动复查确认阻塞仍在，按计划不重试，避免覆盖线上已发布内容。 (from dijiang:turn_1486f3933c2a46b7af4c)
- 2026-12-20 · 2026-12-20：施工通道构建停止（无法核实会保留最新线上版本）持续未恢复，今日增长项「time blocking timer」新页暂缓，未覆盖线上版本；/printable-template 已核验保持上线。已安排 16:41 UTC 复查。 — why: 按跟进指示：通道未恢复时不重写线上版本，仅记录原因并等待复查。 (from dijiang:turn_9f25ddcd7a1c4637a898)
- 2026-12-16 · QA keeps finding: route-1:jtbd-e2e-failed:tool-spec,print-day-plan:day-planner:tool-default-input-error:day-planner:the tool opens with tbstart, tbend filled but required tbdate, tasktitle, tbtaskduration empty, so the f — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_b4976f95-419-infra-qa)
- 2026-12-15 · 本站的 Home 首屏草稿已通过源码检查，但尚未经过浏览器渲染实测。 — why: 本轮 render_draft 返回 owner_browser_unavailable:cloud_browser_held；后续构建应优先补做桌面与手机的视觉和交互验收。 (from run_12690521-c75-design)

## Lessons
- 2026-12-24 · Event attribution: the site's kit reads the rendered shipsite-version meta tag and posts site_version_id (with probe/entrance, no identifiers) to /api/_site/events; untagged production rows come from an older deployed bu — why: Verified 2026-12-24 on the dev Worker: stored row {"site_version_id":"ver_devcheck-1","probe":1,"entrance":true}, sid empty; production served a build whose kit had no tagging (0 hits in its bundles). (from run_a9e6d139-af1)
