import portrait from './art/fusheng.webp';

const suggestions = [
  ['怎样调整正文篇幅？', '不同币种的余额怎么看？', '伴侣日记何时生成？'],
  ['我有哪些资产和债务？', '回顾近期人物关系的变化', '上次生成为什么失败？'],
];

const icons = [
  'M15 5l4 4M4 20l4.5-1L21 6.5 17.5 3 5 15.5Z M13 20h7',
  'M3 6l13-3v4 M3 7h17v13H3z M20 12h-5a2 2 0 0 0 0 4h5',
  'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  'M12 3l9 17H3z M12 9v4m0 3v.3',
];

export function Introduction({ inGame, onPick }: { inGame: boolean; onPick: (text: string) => void }) {
  return <section className="assistant-intro">
    <img src={portrait} alt="浮生" className="assistant-portrait" width="1024" height="1536" />
    <div className="assistant-greeting">
      <div className="assistant-signature">
        <svg aria-hidden="true" viewBox="0 0 24 28" fill="none" stroke="currentColor">
          <path d="M12 1 23 14 12 27 1 14Z M12 1v26M1 14h22" />
          <path fill="currentColor" d="M12 6Q12 14 19 14Q12 14 12 22Q12 14 5 14Q12 14 12 6Z" />
        </svg>
        万界叙事官
      </div>
      <h3>我是<em>浮生</em>。</h3>
      <p>想聊剧情、查玩法，还是让我帮你<span>处理存档？</span>都行。你说吧。</p>
    </div>
    <div className="assistant-ideas">
      {suggestions[Number(inGame)].map((text, i) => <button key={text} onClick={() => onPick(text)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
          <path d={icons[i + Number(inGame)]} />
        </svg>
        {text}
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor"><path d="M3 10h14m-5-5 5 5-5 5" /></svg>
      </button>)}
    </div>
  </section>;
}
