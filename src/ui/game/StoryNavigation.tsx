import './story-navigation.css';

const controls = [
  { action: 'previous', label: '上一回合开头', path: 'M12 19V5m-5 5 5-5 5 5' },
  { action: 'latest', label: '最新回合开头', path: 'M5 5h14m-7 14V9m-4 4 4-4 4 4' },
  { action: 'end', label: '回到底部', path: 'M12 5v14m-5-5 5 5 5-5' },
] as const;

export function StoryNavigation({ hasTurns, hasPrevious, navigate, scrollToEnd }: {
  hasTurns: boolean;
  hasPrevious: boolean;
  navigate: (direction: 'previous' | 'latest') => void;
  scrollToEnd: () => void;
}) {
  return (
    <nav className="story-navigation" aria-label="正文快捷导航">
      {controls.map(({ action, label, path }) => (
        <button key={action} type="button" aria-label={label} aria-controls="story-reader"
          disabled={action === 'previous' ? !hasPrevious : !hasTurns}
          onClick={() => action === 'end' ? scrollToEnd() : navigate(action)}>
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
            strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d={path} />
          </svg>
        </button>
      ))}
    </nav>
  );
}
