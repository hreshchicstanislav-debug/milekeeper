const paths = {
  logo: 'M3 18l5-12 4 9 4-9 5 12M10 19h4',
  home: 'M3 10l9-7 9 7v10h-6v-7H9v7H3Z',
  tool: 'M14 6a5 5 0 0 0-6 6L3 17a3 3 0 0 0 4 4l6-6a5 5 0 0 0 7-6l-4 4-4-4 4-4Z',
  time: 'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l3 2',
  set: 'M3 7h4m5 0h9M3 17h9m5 0h4M7 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M12 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  plus: 'M12 4v16M4 12h16',
  next: 'M9 5l7 7-7 7',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M6 18L18 6',
  oil: 'M12 2Q5 11 5 15a7 7 0 0 0 14 0Q19 11 12 2ZM9 15q0 3 3 3',
  air: 'M3 8h12a3 3 0 1 0-3-3M2 12h17a3 3 0 1 1-3 3M4 16h5a2.5 2.5 0 1 1-2 4',
  belt: 'M4 11a5 5 0 1 1 7-7l9 9a5 5 0 1 1-7 7ZM9 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M19 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  bolt: 'M14 2L4 14h7l-1 8 10-13h-7Z',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

export function partIcon(title: string) {
  if (/фильтр|filter|воздух|air\b/i.test(title)) return 'air';
  if (/масл|жидкост|oil|fluid|антифриз|coolant/i.test(title)) return 'oil';
  if (/ремен|ремн|belt/i.test(title)) return 'belt';
  if (/свеч|plug|аккумулятор|battery/i.test(title)) return 'bolt';
  return 'tool';
}
