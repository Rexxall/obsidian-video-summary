/**
 * A demo note the side panel can create before any backend is set up, in the interface language.
 * The Chinese content is a real result of the bundled workflow (DeepSeek, 2026-10-29) for a short
 * interview written for this purpose; the English and Japanese ones follow the same interview
 * and the same note shape, so each shows what a processed note looks like in that language.
 */
import { interfaceLanguage, tr } from '../utils/i18n';
import { renderTranscriptFold } from '../utils/NoteOutput';

const DEMO_TRANSCRIPT =
  '主持人：欢迎收听本期节目。今天我们聊一聊“如何读一篇论文”。很多同学拿到论文就从第一页读到最后一页，结果一下午过去了，什么也没记住。\n\n嘉宾：对，我推荐三遍读法。第一遍只花五到十分钟，读标题、摘要、引言和结论，再扫一眼图表。读完要能回答五个问题：这篇属于什么类型，和哪些已有工作相关，结论看起来对不对，主要贡献是什么，写得清不清楚。\n\n主持人：第二遍呢？\n\n嘉宾：第二遍大约一小时，认真看图和表，注意坐标轴和误差线，把不懂的参考文献标出来。这一遍不用管证明细节。读完之后，你应该能把论文的主要论证讲给别人听。\n\n主持人：第三遍是不是就是逐字逐句了？\n\n嘉宾：第三遍是“虚拟复现”：假设你是作者，自己从头把工作重做一遍，再和原文对比。这样最容易发现隐藏的假设和缺陷。一般要四到五个小时，只有审稿或者要在这篇基础上做研究时才需要。\n\n主持人：最后给大家一个建议？\n\n嘉宾：读完每篇论文，都用三句话写下它解决了什么问题、怎么解决、还有什么没解决。积累下来就是你自己的文献综述。';

const DEMO_SUMMARY =
  '嘉宾提出论文三遍读法：第一遍 5–10 分钟只读标题、摘要、引言、结论并扫图表，用五个问题完成筛选；第二遍约 1 小时精读图表、核查坐标轴与误差线、标记待查文献，目标是能复述主要论证；第三遍 4–5 小时做虚拟复现，仅在审稿或需在此基础上研究时使用；最后用三句话沉淀为文献综述。';

const DEMO_BODY =
  '<!-- video-summary-generated:start -->\n> [!summary] 核心摘要\n> 本期播客以主持人与嘉宾问答的形式，给出一套按投入成本分层的论文阅读方法 —— ==三遍读法==。第一遍 5–10 分钟只读标题、摘要、引言、结论并扫图表，用五个固定问题完成筛选；第二遍约 1 小时精读图表、核查坐标轴与误差线、标记不懂的参考文献，目标是能复述主要论证；第三遍 4–5 小时做 [[虚拟复现]]，仅在审稿或要在此基础上做研究时使用。收尾给出三句话笔记法，用于长期积累 [[文献综述]] 素材。\n\n---\n\n## 一、人物与语境\n\n### 对话双方与角色分工\n\n| 角色 | 在本次对谈中的定位 | 主要输出 |\n| :--- | :--- | :--- |\n| **主持人** | 推进流程、追问遍次细节、收束结论 | 提出第二遍做法、第三遍是否逐字逐句、最终建议三类问题 |\n| **嘉宾** | 方法的提出者与解释者 | ==三遍读法== 的时间预算、阅读对象、完成标准与适用场景 |\n\n### 对谈主题\n\n- **起点痛点**：很多同学拿到论文就从第一页读到最后一页，结果一下午过去了，什么也没记住。\n- **嘉宾方案**：按阅读目的分层投入时间的三遍读法。\n- **最终落点**：每读一篇论文，用三句话沉淀下来，积累成自己的 [[文献综述]]。\n\n---\n\n## 二、按说话者归属的观点\n\n### 嘉宾：三遍读法总览\n\n| 遍次 | 时间预算 | 核心动作 | 完成标准（读完必须能做到） | 适用场景 |\n| :--- | :--- | :--- | :--- | :--- |\n| **第一遍** | 5–10 分钟 | 读标题、摘要、引言、结论，再扫一眼图表 | 回答五个固定问题 | 所有论文的初筛 |\n| **第二遍** | 约 1 小时 | 认真看图和表，注意坐标轴与误差线，标记不懂的参考文献 | 能把论文的主要论证讲给别人听 | 判断是否值得继续深挖 |\n| **第三遍** | 4–5 小时 | [[虚拟复现]]：假设自己是作者重做一遍，再与原文对比 | 找出隐藏假设与缺陷 | 审稿，或要在这篇论文基础上做研究 |\n\n#### 第一遍：用十分钟判断一篇论文值不值得读\n\n> [!example] 第一遍的五个必答问题\n> 1. 这篇属于什么**类型**？\n> 2. 它和哪些**已有工作**相关？\n> 3. **结论**看起来对不对？\n> 4. 主要**贡献**是什么？\n> 5. 写得**清不清楚**？\n\n- **阅读范围严格限定**：标题、摘要、引言、结论，外加扫一眼图表。\n- **目的不是理解，而是分流**：决定这篇论文值得再花一小时，还是到此为止。\n- 嘉宾强调这一遍只需 5–10 分钟，时间盒本身就是方法的一部分。\n\n#### 第二遍：一小时抓住论证骨架\n\n- 认真看 **图** 和 **表**。\n- 注意 **坐标轴** 与 ==误差线== —— 这是嘉宾明确点名的两个核查位置。\n- 把 **不懂的参考文献** 标出来，留待后续追溯，不在这一遍解决。\n- 这一遍 **不用管证明细节**。\n- **完成标志**：读完能把论文的主要论证讲给别人听。\n\n#### 第三遍：四到五小时的虚拟复现\n\n> [!info]- 虚拟复现的操作定义、收益与门槛\n> **【做法】**\n> - 假设你是作者，自己从头把这项工作重做一遍。\n> - 做完之后，再和原文逐点对比。\n> \n> **【收益】**\n> - 最容易发现原文的 **隐藏假设** 和 **缺陷**。\n> - 原因在于：只有真正重做一遍，未言明的前提才会暴露出来。\n> \n> **【成本与适用门槛】**\n> - 一般需要 4–5 小时。\n> - 嘉宾明确限定：==只有审稿==，或者 ==要在这篇论文基础上做研究== 时才需要做第三遍。\n\n### 嘉宾：收尾建议 —— 三句话笔记法\n\n| 三句话结构 | 对应要回答的问题 |\n| :--- | :--- |\n| 第一句 | 它 **解决了什么问题** |\n| 第二句 | 它 **怎么解决** |\n| 第三句 | 它还 **有什么没解决** |\n\n- 嘉宾的判断：这样一篇篇积累下来，==就是你自己的文献综述==。\n- 该方法与三遍读法配套：读完即写，避免读完即忘。\n\n### 主持人：追问与流程控制\n\n| 主持人的提问 | 提问意图 | 嘉宾的回应要点 |\n| :--- | :--- | :--- |\n| 「第二遍呢？」 | 索要第二遍的时间与具体动作 | 约 1 小时，重在看图和表，不管证明细节 |\n| 「第三遍是不是就是逐字逐句了？」 | 用常见误解去试探方法边界 | 不是逐字逐句，而是虚拟复现 |\n| 「最后给大家一个建议？」 | 把方法收束为一个可执行的沉淀动作 | 三句话笔记法，长期积累成文献综述 |\n\n- **归属提醒**：以上三句均为 ==主持人提问==，不是嘉宾主张；嘉宾的主张以上两节为准。\n\n---\n\n## 三、关键问答\n\n| 问题 | 答案 | 关键约束 |\n| :--- | :--- | :--- |\n| 一篇论文该怎么读？ | 分三遍读，按目的分配时间 | 不是从头读到尾 |\n| 第一遍读什么？ | 标题、摘要、引言、结论，再扫图表 | 限时 5–10 分钟 |\n| 第一遍读完要达成什么？ | 回答类型、相关工作、结论是否可信、主要贡献、写作清晰度五个问题 | 五问缺一不可 |\n| 第二遍读多久、读什么？ | 约 1 小时，认真看图和表 | 注意坐标轴与误差线，不管证明细节 |\n| 第二遍的产出是什么？ | 能把主要论证讲给别人听 | 以复述为验收标准 |\n| 第三遍是逐字逐句读吗？ | 不是，是虚拟复现 | 自己是作者，重做一遍再对比原文 |\n| 第三遍什么时候做？ | 审稿，或要在此论文基础上做研究时 | 成本 4–5 小时，不作为默认动作 |\n| 读完怎么沉淀？ | 三句话：解决什么问题、怎么解决、还有什么没解决 | 长期积累即文献综述 |\n<!-- video-summary-generated:end -->\n';

const EN_TRANSCRIPT = [
  "Host: Welcome back. Today's question is how to read a research paper. A lot of students open a paper and read it from the first page to the last. An afternoon goes by and almost nothing sticks.",
  '',
  'Guest: Right. I recommend three passes. The first takes five to ten minutes: the title, the abstract, the introduction and the conclusion, plus a quick look at the figures. When you finish, you should be able to answer five questions. What kind of paper is it? Which earlier work does it build on? Do the conclusions look sound? What is the main contribution? Is it clearly written?',
  '',
  'Host: And the second pass?',
  '',
  "Guest: About an hour. Look carefully at the figures and tables, check the axes and the error bars, and mark the references you don't know. Leave the proofs for later. Afterwards you should be able to explain the paper's main argument to someone else.",
  '',
  'Host: So the third pass is where you go line by line?',
  '',
  "Guest: The third pass is a virtual re-implementation. You pretend you're the author, redo the work from scratch, then compare your version with the paper. That's where hidden assumptions and flaws show up. It usually takes four or five hours, and you only need it when you're reviewing the paper or building your own research on it.",
  '',
  'Host: One last piece of advice?',
  '',
  "Guest: After every paper, write three sentences: what problem it solves, how it solves it, and what it leaves unsolved. Keep that up and you'll end up with your own literature review.",
].join('\n');

const EN_SUMMARY =
  'The guest reads a paper in three passes: 5–10 minutes on the title, abstract, introduction, conclusion and figures, screened with five questions; about an hour on figures and tables, checking axes and error bars and marking unknown references, until the main argument can be retold; and 4–5 hours of virtual re-implementation, only for reviewing or building on the paper. Three sentences per paper add up to a literature review.';

const EN_BODY = [
  '<!-- video-summary-generated:start -->',
  '> [!summary] Summary',
  '> In a host-and-guest conversation, the guest lays out a way of reading papers that spends time in layers: the ==three-pass method==. The first pass takes 5–10 minutes on the title, abstract, introduction, conclusion and figures, and ends with five fixed questions that decide whether to go on. The second pass takes about an hour on figures and tables, checks the axes and error bars, and marks unknown references, until you can retell the main argument. The third pass is a 4–5 hour [[virtual re-implementation]], used only for reviewing or for building research on the paper. The conversation closes with a three-sentence note per paper that grows into a [[literature review]].',
  '',
  '---',
  '',
  '## 1. Who is talking',
  '',
  '### Roles in the conversation',
  '',
  '| Role | Part in the conversation | What they contribute |',
  '| :--- | :--- | :--- |',
  '| **Host** | Moves the talk along, probes each pass, wraps up | Asks about the second pass, whether the third is line by line, and for a closing tip |',
  '| **Guest** | Proposes and explains the method | The ==three-pass method==: time for each pass, what to read, when a pass is done, when it is worth it |',
  '',
  '### Topic',
  '',
  '- **Starting problem**: many students read a paper from the first page to the last, and an afternoon later almost nothing sticks.',
  "- **Guest's answer**: three passes, each given the time its purpose deserves.",
  '- **Where it ends**: three sentences after every paper, which add up to your own [[literature review]].',
  '',
  '---',
  '',
  '## 2. Points by speaker',
  '',
  '### Guest: the three passes at a glance',
  '',
  '| Pass | Time | What you do | Done when you can | Use it for |',
  '| :--- | :--- | :--- | :--- | :--- |',
  '| **First** | 5–10 min | Read the title, abstract, introduction and conclusion; glance at the figures | Answer five fixed questions | Screening every paper |',
  '| **Second** | About 1 hour | Study the figures and tables, check axes and error bars, mark unknown references | Explain the main argument to someone else | Deciding whether to dig deeper |',
  '| **Third** | 4–5 hours | [[Virtual re-implementation]]: redo the work as if you were the author, then compare with the paper | Name its hidden assumptions and flaws | Reviewing, or building research on the paper |',
  '',
  '#### First pass: ten minutes to decide whether a paper is worth reading',
  '',
  '> [!example] Five questions to answer after the first pass',
  '> 1. What **kind** of paper is it?',
  '> 2. Which **earlier work** does it build on?',
  '> 3. Do the **conclusions** look sound?',
  '> 4. What is the main **contribution**?',
  '> 5. Is it **clearly written**?',
  '',
  '- **Strictly limited reading**: title, abstract, introduction and conclusion, plus a glance at the figures.',
  '- **Sorting, not understanding**: the pass decides whether the paper earns another hour or stops here.',
  '- The guest keeps it to 5–10 minutes; the time box is part of the method.',
  '',
  '#### Second pass: an hour for the shape of the argument',
  '',
  '- Look carefully at the **figures** and **tables**.',
  '- Check the **axes** and the ==error bars==, the two places the guest names.',
  '- Mark **references you do not know** to follow up later, not in this pass.',
  '- **Leave the proofs** for now.',
  "- **Done when**: you can explain the paper's main argument to someone else.",
  '',
  '#### Third pass: four to five hours of virtual re-implementation',
  '',
  '> [!info]- What virtual re-implementation means, what it gives and when it pays off',
  '> **How**',
  '> - Pretend you are the author and redo the work from scratch.',
  '> - Then compare your version with the paper point by point.',
  '> ',
  '> **What it gives**',
  "> - The paper's **hidden assumptions** and **flaws** are easiest to find this way.",
  '> - Only redoing the work brings the unstated premises to the surface.',
  '> ',
  '> **Cost and when to use it**',
  '> - Usually 4–5 hours.',
  '> - The guest limits it to ==reviewing the paper== or ==building your own research on it==.',
  '',
  '### Guest: closing tip, three sentences per paper',
  '',
  '| Sentence | Question it answers |',
  '| :--- | :--- |',
  '| First | What **problem** does it solve? |',
  '| Second | **How** does it solve it? |',
  '| Third | What does it **leave unsolved**? |',
  '',
  "- The guest's view: kept up paper after paper, this ==becomes your own literature review==.",
  '- It pairs with the three passes: write right after reading, before it fades.',
  '',
  '### Host: questions that steer the talk',
  '',
  "| Host's question | Why it is asked | Guest's answer |",
  '| :--- | :--- | :--- |',
  '| "And the second pass?" | Gets the time and steps for the second pass | About an hour on figures and tables; proofs can wait |',
  '| "So the third pass is where you go line by line?" | Tests the method against a common assumption | Not line by line: a virtual re-implementation |',
  '| "One last piece of advice?" | Turns the method into one habit to keep | Three sentences per paper, building into a literature review |',
  '',
  "- **Who said what**: all three lines are ==the host's questions==, not the guest's claims; the guest's claims are in the sections above.",
  '',
  '---',
  '',
  '## 3. Key questions',
  '',
  '| Question | Answer | Condition |',
  '| :--- | :--- | :--- |',
  '| How should you read a paper? | In three passes, with time set by purpose | Not front to back |',
  '| What does the first pass cover? | Title, abstract, introduction, conclusion and a glance at the figures | 5–10 minutes |',
  '| What should the first pass give you? | Answers on kind, related work, soundness, contribution and clarity | All five questions |',
  '| How long is the second pass, and on what? | About an hour on figures and tables | Check axes and error bars; skip the proofs |',
  '| What comes out of the second pass? | You can retell the main argument | Retelling is the test |',
  '| Is the third pass a line-by-line read? | No, a virtual re-implementation | Redo it as the author, then compare |',
  '| When is the third pass worth it? | When reviewing, or building research on the paper | 4–5 hours; not the default |',
  '| How do you keep what you read? | Three sentences: the problem, the method, what is left | Kept up, it becomes a literature review |',
  '<!-- video-summary-generated:end -->',
  '',
].join('\n');

const JA_TRANSCRIPT = [
  '司会：今回のテーマは「論文の読み方」です。論文を手に取ると、最初のページから最後まで順番に読んでしまう学生が多いんですよね。気づけば午後がまるごと終わっていて、ほとんど頭に残っていない。',
  '',
  'ゲスト：そうですね。私は三回に分けて読む方法をすすめています。一回目は五分から十分だけ。タイトル、アブストラクト、序論、結論を読んで、図表にざっと目を通します。読み終えたら、五つの問いに答えられるようにしておきます。どんな種類の論文か、どの先行研究とつながっているか、結論は妥当そうか、主な貢献は何か、わかりやすく書かれているか。',
  '',
  '司会：二回目は？',
  '',
  'ゲスト：一時間ほどかけて、図と表をしっかり見ます。軸の取り方やエラーバーに注意して、知らない参考文献には印をつけておく。証明の細かいところはまだ追わなくて大丈夫です。読み終えたら、論文の主な主張を人に説明できる状態を目指します。',
  '',
  '司会：三回目は、一字一句じっくり読むということですか？',
  '',
  'ゲスト：三回目は「仮想再現」、頭の中で研究を再現してみる段階です。自分が著者になったつもりで研究を一からやり直してみて、それから原文と突き合わせる。隠れた前提や欠陥がいちばん見つかりやすいのがこの段階です。たいてい四、五時間かかるので、査読をするときか、その論文を土台に自分の研究を進めるときだけで十分です。',
  '',
  '司会：最後に、ひとことアドバイスをお願いします。',
  '',
  'ゲスト：一本読み終えるたびに、三文で書き残してください。何の問題を解いたのか、どう解いたのか、何が未解決のまま残っているのか。続けていけば、それがそのまま自分の文献レビューになります。',
].join('\n');

const JA_SUMMARY =
  'ゲストは論文を三回に分けて読む方法を紹介。一回目は5〜10分でタイトル・アブストラクト・序論・結論と図表だけを見て、五つの問いでふるいにかける。二回目は約1時間で図表を読み込み、軸とエラーバーを確かめ、知らない文献に印をつけて、主な主張を説明できるようにする。三回目は4〜5時間かけて仮想再現を行い、査読やその論文を土台に研究するときだけに使う。最後に一本ごとに三文で書き残し、文献レビューとして蓄積する。';

const JA_BODY = [
  '<!-- video-summary-generated:start -->',
  '> [!summary] 要点まとめ',
  '> 司会とゲストの対談形式で、かける時間を段階的に増やしていく論文の読み方、==三回読み==を紹介している。一回目は5〜10分でタイトル・アブストラクト・序論・結論を読み、図表に目を通して、五つの決まった問いで読み進めるかを判断する。二回目は約1時間で図表を読み込み、軸とエラーバーを確かめ、知らない参考文献に印をつけて、主な主張を人に説明できる状態にする。三回目は4〜5時間の[[仮想再現]]で、査読やその論文を土台に研究するときに限って行う。締めくくりに、一本ごとに三文で書き残し[[文献レビュー]]の材料にしていく方法が示される。',
  '',
  '---',
  '',
  '## 1. 話し手と文脈',
  '',
  '### 対談の二人と役割',
  '',
  '| 役割 | この対談での立ち位置 | 主な発言内容 |',
  '| :--- | :--- | :--- |',
  '| **司会** | 進行、各回の中身の確認、まとめ | 二回目のやり方、三回目は精読なのか、最後のアドバイスを質問 |',
  '| **ゲスト** | 方法の提案者・解説者 | ==三回読み==の時間配分、読む範囲、終わりの目安、使いどころ |',
  '',
  '### 対談のテーマ',
  '',
  '- **出発点の悩み**：論文を最初のページから最後まで順に読み、午後がまるごと終わってもほとんど頭に残らない学生が多い。',
  '- **ゲストの提案**：読む目的に合わせて時間をかけ分ける三回読み。',
  '- **行き着く先**：一本読むごとに三文で書き残し、自分の[[文献レビュー]]として積み上げる。',
  '',
  '---',
  '',
  '## 2. 話し手ごとの主張',
  '',
  '### ゲスト：三回読みの全体像',
  '',
  '| 回 | 時間 | やること | 終わりの目安（読み終えてできること） | 使う場面 |',
  '| :--- | :--- | :--- | :--- | :--- |',
  '| **一回目** | 5〜10分 | タイトル・アブストラクト・序論・結論を読み、図表に目を通す | 五つの決まった問いに答える | すべての論文のふるい分け |',
  '| **二回目** | 約1時間 | 図と表を読み込み、軸とエラーバーを確かめ、知らない参考文献に印をつける | 主な主張を人に説明できる | さらに深く読むかの判断 |',
  '| **三回目** | 4〜5時間 | [[仮想再現]]：著者になったつもりで研究をやり直し、原文と突き合わせる | 隠れた前提と欠陥を見つける | 査読、またはその論文を土台にした研究 |',
  '',
  '#### 一回目：読む価値があるかを10分で決める',
  '',
  '> [!example] 一回目で答える五つの問い',
  '> 1. どんな**種類**の論文か',
  '> 2. どの**先行研究**とつながっているか',
  '> 3. **結論**は妥当そうか',
  '> 4. 主な**貢献**は何か',
  '> 5. **わかりやすく**書かれているか',
  '',
  '- **読む範囲を絞る**：タイトル・アブストラクト・序論・結論、それに図表をざっと見るだけ。',
  '- **理解ではなく仕分けが目的**：もう1時間かける価値があるか、ここで止めるかを決める。',
  '- ゲストはこの回を5〜10分に収めると強調しており、時間の区切りそのものが方法の一部になっている。',
  '',
  '#### 二回目：1時間で論証の骨組みをつかむ',
  '',
  '- **図**と**表**をしっかり見る。',
  '- **軸**と==エラーバー==に注意する。ゲストが名指しした二つの確認ポイント。',
  '- **知らない参考文献**には印をつけ、あとで調べる。この回では深追いしない。',
  '- **証明の細部**はまだ追わない。',
  '- **終わりの目安**：論文の主な主張を人に説明できること。',
  '',
  '#### 三回目：4〜5時間の仮想再現',
  '',
  '> [!info]- 仮想再現のやり方・効果・使いどころ',
  '> **やり方**',
  '> - 自分が著者になったつもりで、研究を一からやり直す。',
  '> - そのあとで原文と一つずつ突き合わせる。',
  '> ',
  '> **効果**',
  '> - 原文の**隠れた前提**と**欠陥**がいちばん見つかりやすい。',
  '> - 実際にやり直してみて初めて、書かれていない前提が表に出てくる。',
  '> ',
  '> **コストと使いどころ**',
  '> - ふつうは4〜5時間かかる。',
  '> - ゲストは==査読をするとき==か、==その論文を土台に研究するとき==に限るとしている。',
  '',
  '### ゲスト：締めのアドバイス、三文メモ',
  '',
  '| 三文の構成 | 答える問い |',
  '| :--- | :--- |',
  '| 一文目 | **何の問題**を解いたのか |',
  '| 二文目 | **どう**解いたのか |',
  '| 三文目 | **何が未解決**のまま残っているのか |',
  '',
  '- ゲストの考え：これを一本ずつ積み重ねれば、==そのまま自分の文献レビューになる==。',
  '- 三回読みとセットで使う。読んだらすぐ書き、読んだそばから忘れるのを防ぐ。',
  '',
  '### 司会：質問と進行',
  '',
  '| 司会の質問 | ねらい | ゲストの答えの要点 |',
  '| :--- | :--- | :--- |',
  '| 「二回目は？」 | 二回目の時間と具体的な作業を聞き出す | 約1時間、図表が中心、証明の細部は追わない |',
  '| 「三回目は、一字一句じっくり読むということですか？」 | よくある思い込みで方法の範囲を確かめる | 精読ではなく仮想再現 |',
  '| 「最後に、ひとことアドバイスをお願いします。」 | 方法を続けられる一つの習慣にまとめる | 三文メモ、積み重ねれば文献レビューになる |',
  '',
  '- **発言の帰属**：上の三つはいずれも==司会の質問==で、ゲストの主張ではない。ゲストの主張は前の二節を参照。',
  '',
  '---',
  '',
  '## 3. 主な問答',
  '',
  '| 問い | 答え | 条件 |',
  '| :--- | :--- | :--- |',
  '| 論文はどう読めばよいか | 三回に分け、目的に合わせて時間を配分する | 頭から順に読み通さない |',
  '| 一回目は何を読むか | タイトル・アブストラクト・序論・結論、それに図表 | 5〜10分 |',
  '| 一回目で何がわかればよいか | 種類・先行研究・結論の妥当性・主な貢献・書き方のわかりやすさの五つ | 五つすべてに答える |',
  '| 二回目はどれくらい、何を読むか | 約1時間、図と表を読み込む | 軸とエラーバーを確かめ、証明の細部は追わない |',
  '| 二回目で得るものは | 主な主張を人に説明できる | 説明できるかが合格ライン |',
  '| 三回目は精読か | いいえ、仮想再現 | 著者としてやり直し、原文と比べる |',
  '| 三回目はいつやるか | 査読、またはその論文を土台に研究するとき | 4〜5時間かかるので常にはやらない |',
  '| 読んだ内容をどう残すか | 三文：解いた問題、解き方、残った課題 | 積み重ねれば文献レビューになる |',
  '<!-- video-summary-generated:end -->',
  '',
].join('\n');

interface DemoContent {
  name: string;
  title: string;
  summary: string;
  intro: string;
  body: string;
  transcriptTitle: string;
  transcript: string;
}

/** Where the backend and model are set up; the same words the settings page shows. */
const connectionPath = () =>
  `${tr('设置', 'Settings', '設定')} → Video Summary → ${tr('连接', 'Connection')}`;

function demoContent(): DemoContent {
  switch (interfaceLanguage()) {
    case 'en':
      return {
        name: 'Video Summary example (demo, safe to delete).md',
        title: 'Reading a paper in three passes (demo)',
        summary: EN_SUMMARY,
        intro: `> [!info] This is a Video Summary demo note. No backend was used; delete it whenever you like.\n> Below is what the plugin writes into a note after processing an interview. To process your own videos, open ${connectionPath()}.`,
        body: EN_BODY,
        transcriptTitle: 'Transcript',
        transcript: EN_TRANSCRIPT,
      };
    case 'ja':
      return {
        name: 'Video Summary サンプル（デモ・削除可）.md',
        title: '論文は三回に分けて読む（デモ）',
        summary: JA_SUMMARY,
        intro: `> [!info] Video Summary のデモノートです。バックエンドは使っていないので、いつ削除してもかまいません。\n> インタビューを処理すると、プラグインはノートに次のような内容を書き込みます。自分の動画を処理するには、${connectionPath()} を開いてください。`,
        body: JA_BODY,
        transcriptTitle: '文字起こし',
        transcript: JA_TRANSCRIPT,
      };
    default:
      return {
        name: '视频总结示例（演示，可删除）.md',
        title: '论文三遍读法（演示）',
        summary: DEMO_SUMMARY,
        intro: `> [!info] 这是视频总结的演示笔记，没有连接任何后端，可以直接删除。\n> 下面是插件处理一段访谈后写进笔记的真实样子。想处理自己的视频，打开 ${connectionPath()}。`,
        body: DEMO_BODY,
        transcriptTitle: '原始文稿',
        transcript: DEMO_TRANSCRIPT,
      };
  }
}

export const DEMO_NOTE_NAME = () => demoContent().name;

/** The example's file name in each interface language. */
const DEMO_NOTE_NAMES = [
  'Video Summary example (demo, safe to delete).md',
  'Video Summary サンプル（デモ・削除可）.md',
  '视频总结示例（演示，可删除）.md',
];

/**
 * Where the example note is or goes: one already in the vault, in any interface language, is
 * opened again instead of making a second one; a new one takes the current language's name.
 */
export function demoNotePath(exists: (path: string) => boolean): string {
  const name = DEMO_NOTE_NAME();
  if (exists(name)) return name;
  return DEMO_NOTE_NAMES.find((other) => exists(other)) ?? name;
}

export function demoNoteContent(): string {
  const demo = demoContent();
  return [
    '---',
    'video_summary: true',
    'video_summary_demo: true',
    'source_type: demo',
    'video_summary_status: success',
    'status: success',
    `video_title: ${demo.title}`,
    `summary: ${JSON.stringify(demo.summary)}`,
    '---',
    demo.intro,
    '',
    demo.body,
    `<!-- video-summary-transcript:start -->\n${renderTranscriptFold(demo.transcript, demo.transcriptTitle)}\n<!-- video-summary-transcript:end -->`,
    '',
  ].join('\n');
}
