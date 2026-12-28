import { tr } from './i18n';

export function contentTypeLabel(type: string): string {
  return (
    {
      course: tr('课程', 'Lecture', '講義'),
      interview: tr('访谈', 'Interview', 'インタビュー'),
      tutorial: tr('教程', 'Tutorial', 'チュートリアル'),
      news: tr('新闻', 'News', 'ニュース'),
      meeting: tr('会议', 'Meeting', '会議'),
      review: tr('评测', 'Review', 'レビュー'),
      general: tr('通用', 'General', '一般'),
    }[type] || type
  );
}
