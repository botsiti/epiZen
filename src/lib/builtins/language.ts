export const languagePlugin = {
  name: 'Language', group: 'Daily life', requires: ['periodic'],
  description: 'CEFR placement, daily practice, AI feedback and study notes.',
  viewLabel: 'Initial practice mode', views: ['Recommended', 'Writing', 'Grammar', 'Vocabulary', 'Speaking'],
  sections: [
    { key: 'curriculum', label: 'Mistakes & pattern radar' },
    { key: 'studyNotes', label: 'Study note links & suggestions' },
  ],
} as const;
