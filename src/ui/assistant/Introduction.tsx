import { assistantName, officialAssistant, type CustomAssistant } from '../../assistant/character';
import { CharacterAvatar } from './CharacterAvatar';
import portrait from './art/fusheng.webp';
import { Icon } from './Icon';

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

export function Emblem() {
  return <svg aria-hidden="true" className="fs-emblem" viewBox="0 0 40 40" fill="none" stroke="currentColor">
    <path d="M20 2 35 20 20 38 5 20Z M1 20h38M20 0v40" strokeWidth=".8" />
    <path fill="currentColor" d="M20 6Q21 19 31 20Q21 21 20 34Q19 21 9 20Q19 19 20 6" />
    <circle cx="20" cy="20" r="16" strokeWidth=".5" strokeDasharray="1 3" />
  </svg>;
}

export function Portrait({ custom }: { custom?: CustomAssistant }) {
  if (custom) return <div className="fs-medallion">
    <div className="fs-insignia"><CharacterAvatar custom={custom} /></div>
  </div>;
  return <figure className="fs-portrait">
    <img src={portrait} alt={officialAssistant.name} className="assistant-portrait" width="1024" height="1536" />
    <figcaption aria-hidden="true"><Emblem />黑金王朝</figcaption>
  </figure>;
}

type Intro = { custom?: CustomAssistant; inGame: boolean; onPick: (text: string) => void };

function Ideas({ inGame, onPick }: Intro) {
  return <div className="assistant-ideas">
    {suggestions[Number(inGame)].map((text, i) => <button type="button" key={text} onClick={() => onPick(text)}>
      <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
        <path d={icons[i + Number(inGame)]} />
      </svg>
      {text}
      <Icon name="arrow" />
    </button>)}
  </div>;
}

function Greeting({ custom }: { custom?: CustomAssistant }) {
  if (custom) return <div className="assistant-greeting fs-personal">
    <div className="assistant-signature"><Emblem />自定义助手</div>
    <h3>{assistantName(custom)}</h3>
    <p>{custom.greeting.trim() ? custom.greeting : '你好，今天想聊些什么？'}</p>
  </div>;
  return <div className="assistant-greeting">
    <div className="assistant-signature"><Emblem />{officialAssistant.title}</div>
    <h3>我是<em>{officialAssistant.name}</em>。</h3>
    <p>想聊剧情、查玩法，还是让我帮你<span>处理存档？</span>都行。你说吧。</p>
  </div>;
}

export function DesktopIntroduction(props: Intro) {
  return <div className="fs-preface">
    <Greeting custom={props.custom} />
    <Ideas {...props} />
  </div>;
}

export function PhoneIntroduction(props: Intro) {
  return <div className={props.custom ? 'fs-first-meeting fs-personal-meeting' : 'fs-first-meeting'}>
    <div className="fs-cover"><Portrait custom={props.custom} /><Greeting custom={props.custom} /></div>
    <Ideas {...props} />
  </div>;
}
