import { tr } from './i18n';

export function contentTypeLabel(type: string): string {
  return (
    {
      course: tr('课程', 'Lecture'),
      interview: tr('访谈', 'Interview'),
      tutorial: tr('教程', 'Tutorial'),
      news: tr('新闻', 'News'),
      meeting: tr('会议', 'Meeting'),
      review: tr('评测', 'Review'),
      general: tr('通用', 'General'),
    }[type] || type
  );
}
