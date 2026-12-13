import { useEffect, useState } from 'react';
import type { Point, ViewBox } from '../../../contract';
import { measureFloorScale, type ScaleMeasurement } from '../../../domain/editor/privateData';
import { quantizePoint } from '../../../domain/coords/viewport';
import { Button } from './Button';

export function useLocalBlobUrl(blob: Blob | undefined) {
  const [resource, setResource] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResource({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return resource?.blob === blob ? resource?.url : undefined;
}

export function FloorCalibration({ viewBox, mapUrl, onCalculate }: {
  viewBox: ViewBox; mapUrl?: string | undefined; onCalculate: (value: number, measurement: ScaleMeasurement) => void;
}) {
  const [coords, setCoords] = useState(['', '', '', '']);
  const [next, setNext] = useState(0);
  const [meters, setMeters] = useState('');
  const [error, setError] = useState('');
  const [scale, setScale] = useState<number | null>(null);
  const { minX, minY, width, height } = viewBox;
  const point = (i: number): Point | null => coords[i]?.trim() && coords[i + 1]?.trim()
    ? { x: Number(coords[i]), y: Number(coords[i + 1]) } : null;
  const first = point(0), second = point(2);
  function calculate() {
    if (!first || !second) {
      setError('두 기준점의 좌표를 입력하세요.');
      return;
    }
    // 근거 코드는 받지 않습니다. 층을 저장하면 축척 설정 행위의 내부 기록 참조가 자동으로 붙습니다(setFloorScale).
    const measurement = { first, second, meters: Number(meters), reference: '' };
    const value = measureFloorScale(viewBox, measurement);
    if (value === null) {
      setError('지도 범위 안의 서로 다른 두 점과 양의 실제 거리를 확인하세요.');
      return;
    }
    setError('');
    setScale(value);
    onCalculate(value, measurement);
  }
  return <details className="floor-calibration">
    <summary>두 기준점으로 축척 계산</summary>
    <p>원본 또는 실측에서 실제 거리를 확인한 두 지점을 공개용 SVG의 같은 지점과 대조하세요. 원본의 인쇄 배율만으로 계산하지 않습니다.</p>
    {mapUrl && <div className="floor-calibration__map" style={{ aspectRatio: width / height }}>
      <img src={mapUrl} alt="축척 기준점을 찍을 지도" />
      <svg viewBox={`${minX} ${minY} ${width} ${height}`} aria-label="지도에서 축척 기준점 선택" onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        const p = quantizePoint({ x: minX + width * (event.clientX - rect.left) / rect.width, y: minY + height * (event.clientY - rect.top) / rect.height });
        setCoords(old => old.map((value, index) => index === next ? String(p.x) : index === next + 1 ? String(p.y) : value));
        setNext(next === 0 ? 2 : 0);
        setScale(null);
      }}>
        {first && second && <line x1={first.x} y1={first.y} x2={second.x} y2={second.y} stroke="#1b69f1" vectorEffect="non-scaling-stroke" strokeWidth="2" />}
        {[first, second].map((p, i) => p && <circle key={i} cx={p.x} cy={p.y} r={Math.min(width, height) / 45} fill="#1b69f1" />)}
      </svg>
    </div>}
    <p>{next === 0 ? '첫 번째' : '두 번째'} 점을 지도에서 선택하거나 좌표를 입력하세요.</p>
    <div className="floor-calibration__fields">
      {['기준점 A X', '기준점 A Y', '기준점 B X', '기준점 B Y'].map((label, i) =>
        <label key={label}>{label}<input type="number" step="any" value={coords[i]} onChange={event => {
          setCoords(old => old.map((value, index) => index === i ? event.target.value : value));
          setScale(null);
        }} /></label>)}
      <label>두 점의 실제 거리 (m)<input type="number" step="any" value={meters} onChange={event => { setMeters(event.target.value); setScale(null); }} /></label>
    </div>
    <Button size="s" variant="secondary" onClick={calculate}>계산 결과 적용</Button>
    {scale !== null && <p role="status">1단위 = {scale.toPrecision(8)} m · 층 저장을 누르면 반영됩니다.</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
