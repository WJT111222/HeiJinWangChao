import { openingEdition } from '../../domain/worldbook/mainWorldbook';
import { creationScope, switchCreationScope } from './cityDraft';
import type { Creation } from './model';
import './city-scope.css';

export function CityScope({ form, onChange }: { form: Creation; onChange: (next: Creation) => void }) {
  const scope = creationScope(form);
  const auto = openingEdition(scope) === 'v3' ? 'V3.0' : 'V2.0';
  return <div className="city-scope">
    <div className="scope-switch" role="group" aria-label="开局地域">
      {(['china', 'international'] as const).map(option => <button key={option} type="button"
        aria-pressed={scope === option} onClick={() => onChange(switchCreationScope(form, option))}>
        {option === 'china' ? '中国开局' : '国际开局'}
      </button>)}
    </div>
    <fieldset className="scope-edition">
      <legend className="sr-only">官方世界书版本</legend>
      <span aria-hidden="true">世界书</span>
      {([['auto', '按开局地域'], ['v2', '现代中国 V2.0'], ['v3', '全球版 V3.0']] as const).map(([key, name]) =>
        <label key={key}>
          <input type="radio" name="official-edition" aria-label={name} checked={(form.officialEdition ?? 'auto') === key}
            onChange={() => {
              const next = { ...form };
              if (key === 'auto') delete next.officialEdition;
              else next.officialEdition = key;
              onChange(next);
            }} />
          {key === 'auto' ? '自动 · ' + auto : name}
        </label>)}
    </fieldset>
  </div>;
}
