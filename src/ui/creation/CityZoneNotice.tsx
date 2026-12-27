import type { CityZoneCheck } from './useCityDefaultTimeZone';

export function CityZoneNotice({ check, zone, disabled, confirmed }: {
  check: CityZoneCheck; zone: string; disabled?: boolean; confirmed?: boolean;
}) {
  if (check.loading) return <p className="muted" role="status">正在核对城市默认时区…</p>;
  if (!check.unavailable) return null;
  return <div className="city-zone-notice">
    <p role="status">{check.status === 'timeout' ? '核对超时' : check.status === 'missing'
      ? '目录未提供默认时区' : '暂时无法获取城市默认时区'}。
      {confirmed ? <>已确认使用 <b>{zone}</b>。</> : <>请确认当前时区{zone && <> <b>{zone}</b> </>}是否符合开局设定。</>}
    </p>
    <button type="button" disabled={disabled} onClick={check.retry}>重新核对</button>
  </div>;
}
