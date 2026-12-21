import { useLayoutEffect, useRef } from 'react';
import { assistantName, type CustomAssistant } from '../../assistant/character';
import portrait from './art/fusheng.webp';
import './character-avatar.css';

// Reuse a single decoded image across all replies and release it with the last reader.
const urls = new WeakMap<Blob, { src: string; readers: number }>();

export function CharacterAvatar({ custom }: { custom: CustomAssistant }) {
  const image = useRef<HTMLImageElement>(null);
  const { avatar } = custom;
  useLayoutEffect(() => {
    if (!avatar || !image.current) return;
    const link = urls.get(avatar) ?? { src: URL.createObjectURL(avatar), readers: 0 };
    urls.set(avatar, link);
    link.readers++;
    image.current.src = link.src;
    return () => {
      if (--link.readers) return;
      URL.revokeObjectURL(link.src);
      urls.delete(avatar);
    };
  }, [avatar]);
  return <span className="fs-custom-avatar" aria-hidden="true">
    {avatar ? <img ref={image} alt="" /> : <span>{Array.from(assistantName(custom))[0]}</span>}
  </span>;
}

export function ChatAvatar({ custom }: { custom?: CustomAssistant }) {
  return <span className="assistant-avatar">
    {custom ? <CharacterAvatar custom={custom} /> : <img src={portrait} alt="" width="1024" height="1536" />}
  </span>;
}
