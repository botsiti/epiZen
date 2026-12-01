export const calendarPlugin = {
  name: 'Calendar', group: 'Planning', requires: ['periodic'], routes: ['calendar'],
  description: 'Plan on this Mac or in your connected calendars.',
  viewLabel: 'Initial calendar view', views: ['Remember last view', 'Week', 'Day'],
} as const;
