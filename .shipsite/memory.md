# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-26 · 本页头导航修复只限于共用页头及其相关样式，主工具、日历、存储、打印和全部内链保持不变。 — owner's words: "只修共用页头导航和相关样式，保留主工具、日历、存储、打印和全部内链。" — examples, not rules: 主工具; 日历; 存储; 打印 — why: 操作者要小范围修复，明确要求保留既有功能与内容。 (from owner)
- 2026-12-26 · 页头导航断词与窄屏菜单的修复需要在 1440、1920、1152、1024、768、390、320 各宽度上验证入口可访问、无重叠，且展开菜单后切宽屏不留第二套导航。 — owner's words: "验证所有入口仍能访问，首页及定价、模板、指南在 1440/1920/1152/1024/768/390/320 无重叠，展开后切宽屏不残留第二套。" — examples, not rules: 首页; 定价; 模板; 指南 — why: 操作者列出了这次修复的验收范围与宽度清单。 (from owner)
- 2026-12-25 · Mount the platform unified Google sign-in bridge and verified Stripe relay modules in worker.mjs on the current code (exact provided files), sharing the site fulfillment logic; never create pages or change pricing. — owner's words: "Mount the platform unified Google sign-in bridge and verified Stripe relay modules in worker.mjs on the current code (exact provided files), sharing the site fulfillment logic; never create pages or change pricing." — why: The operator wants these platform modules integrated into this site's existing worker code without altering its page structure or pricing. (from owner)
- 2026-12-23 · 已同意替换卡片所指的线上版本，该选择仅适用于本次部署，上线结果以「进度」为准。 — owner's words: "已同意替换卡片所指的线上版本。这个选择只适用于该次部署，上线结果请看「进度」。" — examples, not rules: 卡片所指的线上版本; 本次部署; 进度 — why: 这是针对本站在当前这轮部署中的具体决定，不是对所有站点的通用规则。 (from owner)
- 2026-12-16 · 为“Time Blocking Planner”生成一份待人工验收的改版预览；按添加任务、排计划、查看时间线的顺序整理工具，让等长时间呈现为等长视觉长度，编辑控件不改变时间比例，并保留指定功能、内容、数据、设置和现有改动。 — owner's words: "请将这份已准备的提案生成待验收的改版预览。按首次添加任务、排计划、查看时间线的顺序整理工具。等长的时间具有相同视觉长度，编辑控件不改变时间比例。保留现有日计划、固定事项、键盘和打印功能。桌面首屏突出当前唯一主操作，统一对齐、间距、层级与控件样式。兼顾宽屏、笔记本和手机，确保结果清晰可见。保留其他功能、原有数据、统计、登录、隐私说明、价格和套餐真实状态、SEO、已有改动与自动化设置。只预览，等人工验收后再上线。" — examples, not rules: 日计划; 固定事项; 键盘和打印功能; 宽屏、笔记本和手机 — why: 这是一项针对该站的改版与保留要求，并明确只预览，待人工验收后再上线。 (from owner)
- 2026-12-16 · 在本站生成预览但只到人工验收为止：不发布、不改动自动化，同时保持固定事项、键盘编辑、短任务、打印和计费切换可用，并保留SEO、用户数据、登录、分析、销售状态、价格和额度。 — owner's words: "只生成预览，等待人工验收，不发布，不调整自动化。" — examples, not rules: 固定事项; 键盘编辑; 短任务; 打印 — why: 运营者要求本轮只做预览并等待人工验收，其他功能和数据一概不动。 (from owner)
- 2026-12-16 · 打印模板页的链接保持在同一段落内，并用语义化的加粗（如strong）标出控件名称。 — owner's words: "打印模板页保持链接在同一段落内，用语义加粗展示控件名称。" — examples, not rules: 打印模板页 — why: 运营者指定打印模板页的排版方式。 (from owner)

## Never do
_(none yet)_

## Product decisions
- 2026-12-26 · 2026-12-26 13:56 UTC 增长复查：发布与托管正常（线上 ver_5af45d9e-52f，发布门禁 live_check 通过，域名 HTTP 200）。三项结转 strat-960ce153（/what-is-time-blocking）、strat-46065e9d（首页 time blocking online 节，content/home.json 与线上一致）、strat-91e59ecc（/time-blo — why: 避免后续复查重复提交已上线页面或重试已暂停的建页任务 (from dijiang:turn_61c33fe3b0e2414da23b)
- 2026-12-26 · 2026-12-26 07:52 UTC 增长复查：发布与托管正常（昨晚与今晨两次发布 run 均 done）。strat-2026-12-22-960ce153（/what-is-time-blocking）、strat-2026-12-22-46065e9d（首页 time blocking online 一节，content/home.json 已含该节）、strat-2026-12-22-91e59ecc（/time-block — why: 每小时复查的结论存档，避免重复提交已上线增长项 (from dijiang:turn_a0b9a3cc9b7245d79c20)
- 2026-12-25 · 2026-12-25 18:07 UTC 增长复查：发布与托管正常（ver_8f452a78-8e7 在线）。strat-2026-12-22-960ce153（/what-is-time-blocking）、strat-2026-12-22-46065e9d（首页 time blocking online 一节）、strat-2026-12-22-91e59ecc（/time-blocking-method）均已上线并核实，全部记 d — why: 三项结转需求全部完成，避免后续每小时复查重复派发或重复建页 (from dijiang:turn_c73cf0d3e0df4fcc83c8)
- 2026-12-25 · 2026-12-25 17:36 UTC 增长复查：发布保护已解除，线上为 ver_8f452a78-8e7。strat-960ce153（/what-is-time-blocking）与 strat-91e59ecc（/time-blocking-method）正式站均 200 在线（后者重复建页已停止、不重试）；strat-46065e9d（首页 time blocking online 节）已在线上版本 content/home. — why: 三项结转增长需求已全部在线核实，避免后续复查重复提交 add_page 造成 duplicate 阻塞。 (from dijiang:turn_d02beb67be4d44d8838a)
- 2026-12-25 · 2026-12-25 17:06 UTC 增长复查：发布与域名正常，正式版 ver_8f452a78-8e7 已上线且 live_check 通过。三项结转需求全部核实落地：strat-2026-12-22-960ce153（/what-is-time-blocking/）200、strat-2026-12-22-91e59ecc（/time-blocking-method/）200，strat-2026-12-22-46065e9d — why: 续写增长日志并防止后续小时复查重复提交已上线需求 (from dijiang:turn_45811786526c424da638)
- 2026-12-25 · 三项 2026-12-22 结转增长需求（strat-2026-12-22-960ce153、strat-2026-12-22-46065e9d、strat-2026-12-22-91e59ecc）已于 2026-12-25 16:33 UTC 全部在正式站核实上线并写入增长日志 done；请勿再重复提交建页。 — why: what-is-time-blocking 与 time-blocking-method 两页正式站均 200，首页 time blocking online 一节已在正式版本 content/home.json 中；此前重复提交 time-blocking-method 建页触发了 add_page_duplicate 拦截。 (from dijiang:turn_d16b99899c35428ca2a0)
- 2026-12-25 · 2026-12-25 14:08 UTC 增长复查：发布与托管已恢复（ver_73841d51-443 已上线）。strat-2026-12-22-960ce153（/what-is-time-blocking）正式站 200 已上线，记 done；strat-2026-12-22-46065e9d（首页 time blocking online 补节）有队列承接（pmq_fce089ea），线上尚未出现，暂不记 done；strat- — why: 按小时复查任务记录真实承接状态，避免重复提交或误标完成 (from dijiang:turn_cdebe06ef8634d06ae69)
- 2026-12-25 · 2026-12-25 11:39 UTC 增长复查：发布保护已解除，线上为 ver_59d89cab-af1；strat-960ce153（/what-is-time-blocking）已上线收录并记 done。run_4b21f377-c11（checkout_started 统计 + /time-blocking-app 指南页 + f0081d11 内链）正在制作，通道忙，strat-46065e9d（首页 time blocki — why: 避免下一轮增长复查重复提交或误判剩余两项已完成 (from dijiang:turn_49ef6026e89d4800ad82)
- 2026-12-25 · 2026-12-25 10:09 UTC 增长复查：发布通道已恢复（新版正在自动部署中，无发布保护报错）。strat-2026-12-22-960ce153（/what-is-time-blocking）已上线并收录，记 done；strat-2026-12-22-46065e9d（首页补 time blocking online 一节）线上和最新版源码均未见该节，strat-2026-12-22-91e59ecc（/time-bloc — why: 避免重复派发或误标增长项完成，供下次复查直接衔接。 (from dijiang:turn_d58ae6deb77f40809bd9)
- 2026-12-25 · 2026-12-25 03:51 UTC 增长日志：发布保护仍生效（线上版本仍为 ver_8d4035ab-125，三条改动仍在排队），预览托管验证连续失败且修复额度已用完（禁止重试与再约检查）。三项已决定增长需求（strat-2026-12-22-960ce153 what is time blocking 新页、strat-2026-12-22-46065e9d 首页补 time blocking online 一节、strat-2 — why: 记录本轮增长复查结果与下一次可行动时间，供后续运行直接衔接。 (from dijiang:turn_fc527ba2cc334ca49a2f)

## Open issues
- 2026-12-25 · 2026-12-25 02:06 UTC 复查：构建与质检通过，发布仍卡在预览托管隔离核验（preview_isolation_unverified），线上版本未变；不重试覆盖、不重复派发增长页，保留现有定时复查（队列已满 6 条）。strat-960ce153 / 46065e9d / 91e59ecc 继续暂缓。 — why: 平台预览托管问题未解除，避免重复重试、覆盖线上或误标增长项完成 (from dijiang:turn_bcbfef81b07a4b448c06)
- 2026-12-24 · 2026-12-24 19:56 UTC 复查：构建与质检均已完成，但最新发布仍在预览托管隔离核验失败（preview_isolation_unverified），线上版本未变；按既定方针不重试、不重复派发增长页，保留每小时复查，strat-2026-12-22-960ce153 / 46065e9d / 91e59ecc 继续暂缓。 — why: 平台预览托管问题未解除，避免覆盖线上或重复排队。 (from dijiang:turn_8af0af6080794eca98b4)
- 2026-12-16 · QA keeps finding: route-1:jtbd-e2e-failed:tool-spec,print-day-plan:day-planner:tool-default-input-error:day-planner:the tool opens with tbstart, tbend filled but required tbdate, tasktitle, tbtaskduration empty, so the f — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_b4976f95-419-infra-qa)
- 2026-12-15 · 本站的 Home 首屏草稿已通过源码检查，但尚未经过浏览器渲染实测。 — why: 本轮 render_draft 返回 owner_browser_unavailable:cloud_browser_held；后续构建应优先补做桌面与手机的视觉和交互验收。 (from run_12690521-c75-design)

## Lessons
- 2026-12-26 · 2026-12-26 12:43 UTC 每小时复查：正式站与域名正常（首页及 /what-is-time-blocking、/time-blocking-method 均 200，09:58 UTC 发布成功）。三项 12-22 结转需求早已全部上线并记 done，无需再核对或提交。当前无在跑任务；run_4edc24b3-2bc（strat-2026-12-26-74a6f2df）与 run_8f186c85-d15（strat-2 — why: 避免后续每小时复查重复提交已上线页面或重试因规划范围暂停的新页 (from dijiang:turn_8743560247964c0cb24e)
- 2026-12-26 · 2026-12-26 13:50 UTC 增长复查：发布保护已解除（线上 ver_5af45d9e-52f，自动发布检查通过）。strat-2026-12-22-960ce153、strat-2026-12-22-46065e9d、strat-2026-12-22-91e59ecc 三项此前已全部上线核实并记 done，本轮不重复提交。周模板新页（strat-2026-12-26-74a6f2df、strat-2026-12-26-771c0766）按站长暂停意见不再重试，等站长确认功能范围后完整规划；其排队的重复启动已撤回。
- 2026-12-25 · 2026-12-25 16:11 UTC 增长复查：发布与托管恢复（run_1d74fbfb、run_65110ed1 发布完成，verify_launch 正常）。strat-2026-12-22-960ce153（/what-is-time-blocking）与 strat-2026-12-22-91e59ecc（/time-blocking-method）正式站均 200 已上线；strat-2026-12-22-46065e9d — why: 三项结转增长需求均已有页面或已发布源码承接，避免后续复查重复提交。 (from dijiang:turn_afc16f985a394ae6a47a)
- 2026-12-25 · 2026-12-25 增长复查：production_changed_outside 保护近期未再出现，但预览托管验证连续失败且修复额度已用完，三项已决定增长需求（what is time blocking 新页、首页补 time blocking online 一节、time blocking method 指南页）本轮未提交、未建页、未再约复查；等预览通道恢复后再提交。 — why: 增长任务要求通道空闲才提交，当前预览验证卡住且本轮禁止重试、建页与安排复查。 (from dijiang:turn_fc527ba2cc334ca49a2f)
- 2026-12-24 · Event attribution: the site's kit reads the rendered shipsite-version meta tag and posts site_version_id (with probe/entrance, no identifiers) to /api/_site/events; untagged production rows come from an older deployed bu — why: Verified 2026-12-24 on the dev Worker: stored row {"site_version_id":"ver_devcheck-1","probe":1,"entrance":true}, sid empty; production served a build whose kit had no tagging (0 hits in its bundles). (from run_a9e6d139-af1)
