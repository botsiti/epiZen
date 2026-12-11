export const calendarPlugin = {
  name: 'Calendar', group: 'Planning', routes: ['calendar'],
  integrations: [{ plugin: 'periodic', description: 'Link calendar blocks to daily tasks and import events into new daily notes.' }],
  description: 'Plan on this Mac or in your connected calendars.',
  viewLabel: 'Initial calendar view', views: ['Remember last view', 'Week', 'Day'],
} as const;
