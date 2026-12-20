const strokes = {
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
