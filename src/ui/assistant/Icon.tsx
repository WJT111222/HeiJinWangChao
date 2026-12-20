const strokes = {
  arrow: 'M3 12h17m-7-7 7 7-7 7',
  feather: 'M3 21 15 9M7 17l-.5-3Q5 7 21 3q-1 7-5 11h-4l1 2q-2 2-6 1',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  quotes: 'M4 5h16v12H9l-5 4zM8 9h8m-8 4h5',
  right: 'm9 5 7 7-7 7',
  tick: 'm4 12 5 5L20 6',
  warning: 'M12 3 2 20h20zM12 9v4m0 3v.4',
  rise: 'M12 20V4m-7 7 7-7 7 7',
  files: 'M7 3h13v14H7zM4 7v14h12M11 8h5m-5 4h3',
  history: 'M3 5v5h5M3.5 10a9 9 0 1 1 .75 6M12 7v5l3 2',
  down: 'm6 9 6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  clear: 'M4 6h16m-11 0V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  model: 'm12 2 9 5-9 5-9-5zM3 12l9 5 9-5M3 17l9 5 9-5',
  retry: 'M20 4v6h-6m5.8-1a8.5 8.5 0 1 0 .2 5',
  send: 'M3 4l19 8-19 8 3-8-3-8zm3 8h16',
  stop: 'M6 6h12v12H6z',
  notice: 'M12 21c-4-2-8-5-8-10V5l8-3 8 3v6c0 5-4 8-8 10Z M12 11v5m0-9v.5',
  seal: 'M5 4h14v16H5zM8.5 8.5h7M8.5 12h4m-4 3.5h6',
  link: 'm9 15 6-6m-3-3 2-2a4.25 4.25 0 1 1 6 6l-3 3m-5 5-2 2a4.25 4.25 0 1 1-6-6l3-3',
  star: 'M12 1Q13 11 22 12 13 13 12 23 11 13 2 12 11 11 12 1z',
};
export function Icon({ name }: { name: keyof typeof strokes }) {
  return <svg className="fs-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round"><path d={strokes[name]} /></svg>;
}
