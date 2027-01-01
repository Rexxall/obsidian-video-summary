import type {
  ContentPromptOutputSchema,
  ContentPromptProfile,
  ContentPromptSection,
  ContentRoutingDecision,
  ContentRoutingReason,
  VideoContentType,
} from '../types';
import { asArray, asRecord, scalarText } from '../utils/json';

export const CONTENT_ROUTER_CONTRACT_VERSION = 'content-routing-v1';
const LOCAL_ROUTE_SCORE_THRESHOLD = 0.52;
export const LOCAL_ROUTE_MARGIN_THRESHOLD = 0.08;
export const BACKEND_ROUTE_CONFIDENCE_THRESHOLD = 0.55;

type RoutableType = Exclude<VideoContentType, 'general'>;
type Channel = 'title' | 'author' | 'transcript' | 'chapter';

const ROUTABLE_TYPES: RoutableType[] = [
  'course',
  'interview',
  'tutorial',
  'news',
  'meeting',
  'review',
];

export const VIDEO_CONTENT_TYPES: VideoContentType[] = [...ROUTABLE_TYPES, 'general'];

interface ContentRouteInput {
  requestedType?: string;
  autoRoute?: boolean;
  backendType?: unknown;
  backendConfidence?: unknown;
  backendReasons?: unknown;
  title?: string;
  author?: string;
  transcript?: string;
  chapters?: unknown;
}

const CHANNELS: Record<Channel, { label: string; perCue: number; cap: number }> = {
  title: { label: '标题', perCue: 0.13, cap: 0.26 },
  author: { label: '作者/频道', perCue: 0.07, cap: 0.07 },
  transcript: { label: '转录', perCue: 0.09, cap: 0.27 },
  chapter: { label: '章节', perCue: 0.12, cap: 0.24 },
};

/** What to look for where, by the name each cue has in the reasons. */
const CUES: Record<RoutableType, Record<Channel, Record<string, RegExp>>> = {
  course: {
    title: {
      课程或讲授形式: /\b(?:course|lecture|class|seminar)\b|课程|講義|授業|セミナー/i,
      连续课次或模块编号:
        /\b(?:lesson|module|week)\s*\d+\b|第\s*\d+\s*(?:课|講|回|章)|第[一二三四五六七八九十]+课/i,
      教学大纲或学习目标: /\bsyllabus\b|教学大纲|シラバス|学習目標/i,
    },
    author: {
      教育机构署名: /\b(?:academy|university|school|education)\b|大学|学院|教育|アカデミー/i,
    },
    transcript: {
      明确学习目标:
        /\b(?:learning objectives?|by the end of (?:this )?lesson)\b|学习目标|本节课(?:将|要)|学習目標|この講義では/i,
      '概念、理论或定义讲解': /\b(?:concept|theory|definition)\b|概念|理论|定义|概念|理論|定義/i,
      '练习、作业或复习安排':
        /\b(?:exercise|assignment|recap|review questions?)\b|练习|作业|复习题|演習|課題|復習/i,
    },
    chapter: {
      章节呈课程序列: /\b(?:lesson|module|week|lecture)\s*\d+\b|第\s*\d+\s*(?:课|講|回|章)/i,
      教学型章节: /\b(?:objectives?|recap|exercise)\b|学习目标|复习|练习|学習目標|復習|演習/i,
    },
  },
  interview: {
    title: {
      访谈或对谈形式:
        /\b(?:interview|conversation|fireside chat)\b|访谈|采访|对谈|专访|インタビュー|対談/i,
      标题突出受访者或嘉宾: /\b(?:with|featuring|guest)\b|嘉宾|做客|ゲスト|〜に聞く/i,
    },
    author: {
      对话型频道署名: /\b(?:podcast|talks?|dialogue)\b|播客|访谈|ポッドキャスト|トーク/i,
    },
    transcript: {
      '主持人、嘉宾或问答标签':
        /\b(?:interviewer|host|guest|question|answer)\s*[:：]|主持人|嘉宾|采访者|提问[:：]|司会|ゲスト|質問[:：]/i,
      采访式提问衔接:
        /\b(?:let me ask|my next question|thanks for joining)\b|想请问|下一个问题|感谢.*(?:做客|接受采访)|お聞きしたい|次の質問/i,
      受访者个人观点或经历:
        /\b(?:in my experience|from my perspective)\b|我的经历|我的看法|経験から|私の考え/i,
    },
    chapter: {
      问答型章节: /\b(?:q\s*&\s*a|question|conversation)\b|问答|提问|对谈|質疑応答|質問/i,
      人物经历型章节: /\b(?:guest|career|experience)\b|嘉宾|经历|生涯|ゲスト|経験/i,
    },
  },
  tutorial: {
    title: {
      操作教程或指南形式:
        /\b(?:tutorial|how to|step[- ]by[- ]step|guide)\b|教程|如何|手把手|チュートリアル|やり方|方法/i,
      从零或新手导向: /\b(?:from scratch|beginner'?s? guide)\b|从零开始|零基础|初心者|ゼロから/i,
    },
    author: {
      实作型频道署名:
        /\b(?:developer|maker|workshop|lab)\b|开发者|工坊|实验室|開発|ワークショップ/i,
    },
    transcript: {
      前置条件或材料清单:
        /\b(?:prerequisite|you will need|requirements?)\b|准备工作|你需要|前提条件|必要なもの|事前準備/i,
      连续操作步骤:
        /\b(?:first|next|then|finally),?\s+(?:open|click|install|run|select|create|add)\b|首先.*(?:打开|点击|安装)|然后.*(?:运行|选择|创建)|まず.*(?:開く|クリック|インストール)|次に/i,
      结果验证或故障排查:
        /\b(?:verify|check that|troubleshoot|if .* fails?)\b|验证|检查是否|故障排除|如果.*失败|確認|トラブルシュート|うまくいかない/i,
    },
    chapter: {
      安装或步骤章节:
        /\b(?:setup|installation|step)\s*\d*\b|安装|配置|步骤|セットアップ|インストール|手順/i,
      验证或排错章节:
        /\b(?:verify|test|troubleshoot|finish)\b|验证|测试|排错|確認|テスト|トラブル/i,
    },
  },
  news: {
    title: {
      新闻或快讯形式: /\b(?:breaking|news|news update|report)\b|新闻|快讯|报道|ニュース|速報|報道/i,
      时效性更新措辞: /\b(?:latest|today|live updates?)\b|最新|今日|突发|現地|きょう|ライブ更新/i,
    },
    author: {
      新闻媒体署名:
        /\b(?:news|times|post|press|broadcast)\b|新闻|日报|电视台|通讯社|新聞|放送|通信社/i,
    },
    transcript: {
      来源归因或官方声明:
        /\b(?:according to|officials? said|in a statement)\b|据.*(?:称|表示)|官方表示|声明称|によると|発表しました/i,
      '记者、地点或时间线索':
        /\b(?:reporting from|our correspondent|at \d{1,2}(?::\d{2})?\s*(?:am|pm))\b|记者.*报道|当地时间|現地から|記者/i,
      持续事件更新:
        /\b(?:developing story|we will continue to update)\b|持续更新|后续报道|続報|随時更新/i,
    },
    chapter: {
      事件时间线章节:
        /\b(?:timeline|what happened|latest)\b|事件经过|最新进展|時系列|何が起きた|最新情報/i,
      '回应、影响或后续章节':
        /\b(?:reaction|impact|what next)\b|各方回应|影响|后续|反応|影響|今後/i,
    },
  },
  meeting: {
    title: {
      会议或同步形式:
        /\b(?:meeting|standup|sync|retrospective|town hall)\b|会议|例会|复盘会|全员会|会議|ミーティング|振り返り/i,
      议程或会议纪要: /\b(?:minutes|agenda)\b|会议纪要|议程|会議録|議事録|アジェンダ/i,
    },
    author: {
      团队或项目组署名:
        /\b(?:team|project|working group)\b|团队|项目组|工作组|チーム|プロジェクト/i,
    },
    transcript: {
      明确会议议程: /\b(?:agenda|today'?s topics?)\b|今天的议程|本次议题|本日の議題|アジェンダ/i,
      决策或决议表述: /\b(?:we decided|decision|approved)\b|决定|决议|通过|合意しました|決定|承認/i,
      '行动项、负责人或期限':
        /\b(?:action item|owner|due date|deadline)\b|行动项|负责人|截止日期|待办|アクションアイテム|担当|期限/i,
    },
    chapter: {
      '议程、讨论或决策章节': /\b(?:agenda|discussion|decision)\b|议程|讨论|决策|議題|議論|決定/i,
      行动项或下一步章节:
        /\b(?:action items?|next steps?)\b|行动项|下一步|待办|アクション|次のステップ/i,
    },
  },
  review: {
    title: {
      '评测、体验或开箱形式':
        /\b(?:review|hands[- ]on|unboxing|tested)\b|测评|评测|开箱|体验|レビュー|実機|使ってみた/i,
      对比评测形式: /\b(?:vs\.?|versus|comparison)\b|对比|比较|横评|比較|どっち/i,
    },
    author: {
      评测型频道署名: /\b(?:reviews?|testing|tech)\b|测评|评测|科技|レビュー|検証|テック/i,
    },
    transcript: {
      优缺点或权衡:
        /\b(?:pros? and cons?|advantages? and disadvantages?)\b|优点|缺点|利弊|メリット|デメリット|長所|短所/i,
      '价格、规格或测试数据':
        /\b(?:price|value|specifications?|benchmark)\b|价格|性价比|参数|跑分|価格|コスパ|仕様|ベンチマーク/i,
      适用人群或购买结论:
        /\b(?:recommend|worth (?:it|buying)|verdict)\b|推荐|值不值得|购买建议|结论|おすすめ|買うべき|結論/i,
    },
    chapter: {
      产品维度章节:
        /\b(?:design|performance|battery|camera)\b|外观|性能|续航|相机|デザイン|性能|バッテリー|カメラ/i,
      '优缺点、结论或对比章节':
        /\b(?:pros?|cons?|verdict|comparison)\b|优缺点|结论|对比|長所|短所|結論|比較/i,
    },
  },
};

interface StructureRule {
  weight: number;
  message: string;
  holds: (transcript: string, chapters: string[]) => boolean;
}

const sequentialChapters = (chapters: string[]) =>
  chapters.length >= 3 &&
  countMatching(
    chapters,
    /(?:\b(?:lesson|module|step|part)\s*\d+\b|第\s*\d+\s*(?:课|講|回|章)|步骤\s*\d+|手順\s*\d+)/i,
  ) >= 2;

/** Signs in how the whole video is built, which no single phrase shows. */
const STRUCTURE_RULES: Record<RoutableType, StructureRule[]> = {
  course: [
    {
      weight: 0.16,
      message: '多个连续课次/模块形成教学序列。',
      holds: (_, chapters) => sequentialChapters(chapters),
    },
    {
      weight: 0.12,
      message: '转录同时包含目标、讲解和练习式教学结构。',
      holds: (transcript) =>
        countMatches(
          transcript,
          /(?:学习目标|练习|复习|learning objective|exercise|recap|学習目標|演習|復習)/gi,
        ) >= 3,
    },
  ],
  interview: [
    {
      weight: 0.18,
      message: '转录存在多轮、可区分角色的问答结构。',
      holds: (transcript) =>
        countMatches(
          transcript,
          /(?:^|\n)\s*(?:q|a|host|guest|interviewer|主持人|嘉宾|采访者|司会|ゲスト)\s*[:：]/gim,
        ) >= 4,
    },
    {
      weight: 0.1,
      message: '多轮问题与第一人称回答共同出现。',
      holds: (transcript) =>
        countMatches(transcript, /[?？]\s*(?:\n|$)/gm) >= 3 &&
        countMatches(transcript, /(?:我|私|my|we|我们|私たち)/gi) >= 3,
    },
  ],
  tutorial: [
    {
      weight: 0.16,
      message: '转录具有至少三段连续操作顺序。',
      holds: (transcript) =>
        countMatches(
          transcript,
          /(?:first|next|then|finally|首先|接下来|然后|最后|まず|次に|それから|最後に)/gi,
        ) >= 3,
    },
    {
      weight: 0.14,
      message: '章节形成连续操作步骤。',
      holds: (_, chapters) => sequentialChapters(chapters),
    },
  ],
  news: [
    {
      weight: 0.15,
      message: '转录对多个陈述进行了信源归因。',
      holds: (transcript) =>
        countMatches(
          transcript,
          /(?:according to|said in a statement|reported by|据.+表示|记者报道|によると|発表しました)/gi,
        ) >= 2,
    },
    {
      weight: 0.1,
      message: '包含多个明确日期或事件时间线索。',
      holds: (transcript) =>
        countMatches(
          transcript,
          /(?:\b\d{1,2}:\d{2}\b|\b20\d{2}[-/年]\d{1,2}|当地时间|現地時間|today|yesterday|今日|昨日)/gi,
        ) >= 2,
    },
  ],
  meeting: [
    {
      weight: 0.18,
      message: '多项行动项同时带有负责人或期限结构。',
      holds: (transcript) =>
        countMatches(
          transcript,
          /(?:action item|owner|deadline|行动项|负责人|截止|アクションアイテム|担当|期限)/gi,
        ) >= 3,
    },
    {
      weight: 0.12,
      message: '章节同时区分决策与后续行动。',
      holds: (_, chapters) =>
        countMatching(chapters, /(?:decision|决定|決定)/i) > 0 &&
        countMatching(chapters, /(?:action|next|行动|下一步|アクション|次)/i) > 0,
    },
  ],
  review: [
    {
      weight: 0.16,
      message: '转录从多个角度成对讨论优点与限制。',
      holds: (transcript) =>
        countMatches(
          transcript,
          /(?:pros?|cons?|advantage|disadvantage|优点|缺点|优势|不足|メリット|デメリット|長所|短所)/gi,
        ) >= 3,
    },
    {
      weight: 0.12,
      message: '章节按评测维度组织并包含结论。',
      holds: (_, chapters) =>
        chapters.length >= 3 &&
        countMatching(
          chapters,
          /(?:design|performance|price|verdict|外观|性能|价格|结论|デザイン|性能|価格|結論)/i,
        ) >= 2,
    },
  ],
};

/** Key, heading and purpose; a section is required and needs evidence unless the row says less. */
type SectionRow = [string, string, string, ('recommended' | 'optional')?];

const SECTIONS: Record<VideoContentType, SectionRow[]> = {
  course: [
    ['learning_goals', '学习目标', '列出学完后应能解释或完成的事项。', 'recommended'],
    ['concept_map', '概念地图', '组织核心概念、定义及其关系。'],
    ['lesson_outline', '课程结构', '按讲授顺序还原章节脉络。'],
    ['key_explanations', '重点讲解', '提炼关键解释、例子与推导。'],
    ['practice_and_review', '练习与复习', '保留练习、作业和复习提示。', 'optional'],
  ],
  interview: [
    ['participants_and_context', '人物与语境', '说明主持人、受访者及访谈背景。', 'recommended'],
    ['themes', '对谈主题', '归纳实际讨论的主题，不把问题当作回答。'],
    ['viewpoints_by_speaker', '人物观点', '按说话者分离观点和经历。'],
    ['notable_exchanges', '关键问答', '保留重要提问、回答及上下文。'],
    ['open_questions', '未决问题', '记录回避、分歧或仍未回答的问题。', 'optional'],
  ],
  tutorial: [
    [
      'outcome_and_prerequisites',
      '目标与前置条件',
      '说明最终成果、环境、材料和假设。',
      'recommended',
    ],
    ['materials_and_setup', '准备与配置', '列出工具、版本、输入和初始设置。', 'recommended'],
    ['ordered_steps', '操作步骤', '按顺序写出可复现步骤，不补造缺失操作。'],
    ['verification_and_troubleshooting', '验证与排错', '说明如何验证结果及已提到的故障处理。'],
    ['final_checklist', '完成检查表', '生成可执行的收尾检查项。', 'optional'],
  ],
  news: [
    ['event_snapshot', '事件概览', '用人物、事件、时间、地点概括已确认信息。'],
    ['timeline', '时间线', '区分事件发生时间与报道发布时间。'],
    ['actors_and_attribution', '相关方与信源', '逐项保留发言人、机构及归因。'],
    ['evidence_and_uncertainty', '证据与不确定性', '分开已确认事实、主张和未知事项。'],
    ['implications_and_follow_up', '影响与后续', '说明报道提出的影响和待验证进展。', 'optional'],
  ],
  meeting: [
    ['meeting_context', '会议背景', '记录会议目标、参与者和议程范围。', 'recommended'],
    ['decisions', '已定事项', '只收录明确形成的决定和批准。'],
    ['action_items', '行动项', '以事项、负责人、期限和状态组织待办。'],
    ['discussion_summary', '讨论摘要', '按议题概括论点、依据和分歧。'],
    [
      'open_issues_and_next_meeting',
      '未决事项与下次会议',
      '记录阻塞、待确认项和后续安排。',
      'optional',
    ],
  ],
  review: [
    [
      'review_scope_and_criteria',
      '评测范围与标准',
      '说明评测对象、版本、条件和评价标准。',
      'recommended',
    ],
    ['product_or_subject_facts', '对象事实', '分开规格事实、体验判断和厂商主张。'],
    ['strengths', '优势', '记录有具体依据的优点。'],
    ['weaknesses_and_tradeoffs', '不足与权衡', '记录限制、代价和适用边界。'],
    ['verdict_and_fit', '结论与适用人群', '给出有条件的结论，不把个人偏好普遍化。'],
  ],
  general: [
    ['overview', '内容概览', '概括主题、目的和范围。', 'recommended'],
    ['key_points', '关键内容', '按逻辑组织主要信息。'],
    ['evidence_and_caveats', '证据与限制', '标注可核对依据、推断和缺失信息。'],
    ['takeaways', '可用结论', '提炼后续可复用的结论或行动。', 'optional'],
  ],
};

const PROFILE_OBJECTIVES: Record<VideoContentType, string> = {
  course: '把系统讲授转成可学习、可复习并可回看证据的课程笔记。',
  interview: '保留人物归属和问答语境，避免把主持人的问题误写成嘉宾观点。',
  tutorial: '生成可复现、可验证且不补造缺失步骤的操作说明。',
  news: '生成带时间线、信源归因和不确定性边界的事件记录。',
  meeting: '把会议转成决策、行动项、讨论依据和未决事项。',
  review: '区分对象事实、体验判断、权衡与适用人群。',
  general: '在类型证据不足时生成中性的结构化摘要，不假装已识别特定体裁。',
};

/** A fresh copy each time, so a caller may change what it gets. */
function getContentPromptProfile(type: VideoContentType): ContentPromptProfile {
  const sections = SECTIONS[type].map(
    ([key, heading, purpose, need]): ContentPromptSection => ({
      key,
      heading,
      purpose,
      required: need !== 'optional',
      evidence: need ? 'recommended' : 'required',
    }),
  );
  return {
    id: `video-content-${type}-v1`,
    version: 1,
    content_type: type,
    objective: PROFILE_OBJECTIVES[type],
    sections,
    output_schema: buildOutputSchema(type, sections),
    guardrails: [
      '只使用标题、作者、章节、转录和结构化证据中可见的信息。',
      '关键词命中只是弱信号，不能单独当作内容类型或事实证明。',
      '事实性结论应引用 evidence_segment_ids；没有证据时明确标注未知。',
      '不得伪造说话者、时间点、操作步骤、决定、信源或评测数据。',
    ],
  };
}

/**
 * Resolve the requested content type with an explicit precedence:
 * manual selection > sufficiently confident structured backend value > local
 * multi-signal inference > general fallback.
 */
export function resolveContentRoute(input: ContentRouteInput): ContentRoutingDecision {
  const requested = normalizeContentType(input.requestedType);
  if (requested) {
    return decision(requested, 1, 'manual', [
      {
        signal: 'request',
        message: `用户明确选择 ${requested}；手动选择覆盖后端和自动判断。`,
      },
    ]);
  }

  const backendType = normalizeContentType(input.backendType);
  const confidence = normalizeConfidence(input.backendConfidence);
  let rejection = '';
  if (backendType && confidence === undefined) {
    rejection = `后端 content_type=${backendType} 没有显式置信度，不能覆盖本地可见证据。`;
  } else if (backendType && confidence !== undefined) {
    if (confidence >= BACKEND_ROUTE_CONFIDENCE_THRESHOLD) {
      return decision(backendType, confidence, 'backend', [
        { signal: 'backend', message: `后端返回受支持的结构化 content_type=${backendType}。` },
        ...normalizeBackendReasons(input.backendReasons),
      ]);
    }
    rejection = `后端 content_type=${backendType} 的显式置信度 ${Math.round(
      confidence * 100,
    )}% 低于采用阈值，继续使用本地可见证据判断。`;
  } else if (hasValue(input.backendType)) {
    rejection = '后端 content_type 不在受支持枚举中，未采用。';
  }

  const route =
    input.autoRoute === false
      ? decision('general', 1, 'fallback', [
          { signal: 'fallback', message: '自动路由已关闭且没有有效手动类型，使用 general。' },
        ])
      : inferLocalRoute(input);
  if (rejection) route.reasons.unshift({ signal: 'backend', message: rejection });
  return route;
}

export function buildContentRoutingPromptContract(
  requestedType: string = 'auto',
  autoRoute = true,
) {
  const requested = normalizeContentType(requestedType);
  return {
    contract_version: CONTENT_ROUTER_CONTRACT_VERSION,
    requested_type: requested || 'auto',
    auto_route: autoRoute,
    allowed_types: [...VIDEO_CONTENT_TYPES],
    fallback_type: 'general',
    minimum_local_score: LOCAL_ROUTE_SCORE_THRESHOLD,
    minimum_margin: LOCAL_ROUTE_MARGIN_THRESHOLD,
    policies: [
      '手动 requested_type 永远覆盖自动路由和后端预测。',
      '自动判断必须综合至少两类可见信号；单个关键词不能决定类型。',
      '最高候选分或领先差不足时必须回退 general。',
      '返回的 content_type 必须与所选 prompt profile 和 sections schema 一致。',
    ],
    profiles: (requested ? [requested] : VIDEO_CONTENT_TYPES).map(getContentPromptProfile),
  };
}

function inferLocalRoute(input: ContentRouteInput): ContentRoutingDecision {
  const chapters = normalizeChapters(input.chapters);
  const evidence: Record<Channel, string> = {
    title: normalizeText(input.title),
    author: normalizeText(input.author),
    transcript: normalizeText(input.transcript).slice(0, 50_000),
    chapter: chapters.join('\n').slice(0, 20_000),
  };
  const candidates = ROUTABLE_TYPES.map((type) => scoreCandidate(type, evidence, chapters)).sort(
    (left, right) => right.score - left.score || left.type.localeCompare(right.type),
  );
  const [top, second] = candidates;
  const margin = top.score - second.score;
  const signalCount = new Set(top.reasons.map((reason) => reason.signal)).size;
  const candidateScores = Object.fromEntries(candidates.map(({ type, score }) => [type, score]));

  let doubt = '';
  if (top.score === 0) {
    doubt = '标题、作者、转录和章节中没有足够的体裁线索。';
  } else if (top.score < LOCAL_ROUTE_SCORE_THRESHOLD) {
    doubt = `最高候选 ${top.type} 的综合分 ${top.score} 低于阈值，关键词不单独决定类型。`;
  } else if (margin < LOCAL_ROUTE_MARGIN_THRESHOLD) {
    doubt = `${top.type} 与 ${second.type} 的分差仅 ${round(margin)}，存在歧义。`;
  } else if (signalCount < 2) {
    doubt = `最高候选只覆盖 ${signalCount} 类信号，证据来源不足。`;
  }
  if (doubt) {
    const confidence =
      0.45 +
      Math.max(0, LOCAL_ROUTE_SCORE_THRESHOLD - top.score) * 0.35 +
      Math.min(0.15, margin * 0.3);
    return decision(
      'general',
      clamp(confidence, 0.45, 0.75),
      'fallback',
      [...top.reasons.slice(0, 4), { signal: 'fallback', message: doubt }],
      candidateScores,
    );
  }
  const confidence =
    0.5 +
    top.score * 0.35 +
    Math.min(0.1, margin * 0.25) +
    Math.min(0.05, (signalCount - 2) * 0.025);
  return decision(
    top.type,
    clamp(confidence, 0.6, 0.96),
    'local',
    [
      ...top.reasons,
      {
        signal: 'structure',
        message: `综合 ${signalCount} 类可见信号；领先下一候选 ${round(margin)}。`,
      },
    ],
    candidateScores,
  );
}

function scoreCandidate(
  type: RoutableType,
  evidence: Record<Channel, string>,
  chapters: string[],
): { type: RoutableType; score: number; reasons: ContentRoutingReason[] } {
  const reasons: ContentRoutingReason[] = [];
  let score = 0;
  for (const channel of Object.keys(CHANNELS) as Channel[]) {
    const found = Object.entries(CUES[type][channel]).filter(([, pattern]) =>
      pattern.test(evidence[channel]),
    );
    if (!found.length) continue;
    const { label, cap, perCue } = CHANNELS[channel];
    const contribution = Math.min(cap, found.length * perCue);
    score += contribution;
    reasons.push({
      signal: channel,
      message: `${label}提供${found.map(([cue]) => `“${cue}”`).join('、')}线索。`,
      weight: round(contribution),
    });
  }

  const structure = STRUCTURE_RULES[type].filter((rule) =>
    rule.holds(evidence.transcript, chapters),
  );
  score += round(structure.reduce((sum, rule) => sum + rule.weight, 0));
  for (const { message, weight } of structure) {
    reasons.push({ signal: 'structure', message, weight });
  }
  return { type, score: round(clamp(score, 0, 0.95)), reasons };
}

function decision(
  type: VideoContentType,
  confidence: number,
  source: ContentRoutingDecision['source'],
  reasons: ContentRoutingReason[],
  candidateScores?: Partial<Record<VideoContentType, number>>,
): ContentRoutingDecision {
  return {
    type,
    confidence: round(clamp(confidence, 0, 1)),
    source,
    reasons,
    prompt_profile: getContentPromptProfile(type),
    candidate_scores: candidateScores,
  };
}

function buildOutputSchema(
  type: VideoContentType,
  sections: ContentPromptSection[],
): ContentPromptOutputSchema {
  const sectionProperties = Object.fromEntries(
    sections.map((item) => [
      item.key,
      {
        type: 'string' as const,
        description: `${item.purpose} Evidence policy: ${item.evidence}.`,
      },
    ]),
  );
  return {
    type: 'object',
    required: ['content_type', 'summary', 'sections', 'evidence_claims', 'content_routing'],
    properties: {
      content_type: {
        type: 'string',
        const: type,
        description: 'The resolved supported content type.',
      },
      summary: {
        type: 'string',
        description: 'A concise overview grounded in the supplied source.',
      },
      sections: {
        type: 'object',
        required: sections.filter((item) => item.required).map((item) => item.key),
        properties: sectionProperties,
      },
      evidence_claims: {
        type: 'array',
        description: 'Factual claims with references to existing segment ids.',
        items: {
          type: 'object',
          required: ['claim', 'evidence_segment_ids'],
          properties: {
            claim: { type: 'string' },
            evidence_segment_ids: { type: 'array', items: { type: 'string' } },
            confidence: { type: 'number' },
          },
        },
      },
      content_routing: {
        type: 'object',
        required: ['type', 'confidence', 'reasons', 'prompt_profile'],
        properties: {
          type: { type: 'string', const: type },
          confidence: { type: 'number' },
          reasons: { type: 'array', items: { type: 'string' } },
          prompt_profile: { type: 'string', const: `video-content-${type}-v1` },
        },
      },
    },
  };
}

function normalizeContentType(raw: unknown): VideoContentType | undefined {
  const value = scalarText(raw).trim().toLowerCase();
  return VIDEO_CONTENT_TYPES.find((type) => type === value);
}

function normalizeConfidence(raw: unknown): number | undefined {
  const value = Number(scalarText(raw));
  if ((raw ?? '') === '' || typeof raw === 'boolean' || !Number.isFinite(value)) return undefined;
  return clamp(value > 1 && value <= 100 ? value / 100 : value, 0, 1);
}

function normalizeBackendReasons(raw: unknown): ContentRoutingReason[] {
  return asArray(raw)
    .map((item) => (typeof item === 'string' ? item : scalarText(asRecord(item).message)))
    .map((message) => message.replace(/\s+/g, ' ').trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 8)
    .map((message) => ({ signal: 'backend', message }));
}

function normalizeChapters(raw: unknown): string[] {
  return asArray(raw)
    .map((item) => {
      if (typeof item === 'string') return normalizeText(item);
      const record = asRecord(item);
      const title = ['title', 'name', 'label', 'text', 'summary']
        .map((key) => record[key])
        .find((value) => typeof value === 'string' && value.trim());
      return normalizeText(title);
    })
    .filter(Boolean)
    .slice(0, 100);
}

function normalizeText(raw: unknown): string {
  return scalarText(raw)
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function countMatches(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

function countMatching(items: string[], pattern: RegExp): number {
  return items.filter((item) => pattern.test(item)).length;
}

function hasValue(value: unknown): boolean {
  return scalarText(value).trim() !== '' || (typeof value === 'object' && value !== null);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
