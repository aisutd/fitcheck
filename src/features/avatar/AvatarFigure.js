import { useEffect, useState } from 'react';
import { useThree } from '@react-three/fiber/native';
import { loadAvatar } from './avatarGeometry';

const SKIN_COLOR = { deep: '#6B4636', tan: '#A87656', medium: '#C9987A', light: '#E6C4AE' };
const HAIR_COLOR = { dark: '#2A211C', brown: '#5E3C26', copper: '#9A4A28' };
const OUTFIT_COLOR = { forest: '#315A48', terracotta: '#B55F49', blue: '#476F91', plum: '#79556F' };
const FRAME_SCALE = { petite: [0.96, 0.94, 0.96], average: [1, 1, 1], tall: [1.02, 1.06, 1.02] };
const HAIR_PART = { short: 'hairShort', long: 'hairLong', curly: 'hairCurly' };

export function AvatarLights() {
  return (
    <>
      <hemisphereLight args={['#F4F7F5', '#9C9286', 1.55]} />
      <directionalLight position={[2.4, 3.2, 4.2]} intensity={2.35} color="#FFF1E2" />
      <directionalLight position={[-4, 1.6, 2.6]} intensity={0.75} color="#DCE8F2" />
      <directionalLight position={[-2.4, 3, -3.6]} intensity={1.5} color="#FFFFFF" />
      <directionalLight position={[3, 1.5, -3]} intensity={0.8} color="#F3E9DC" />
    </>
  );
}

function Skin({ geometry, color }) {
  return (
    <mesh geometry={geometry}>
      <meshPhysicalMaterial color={color} vertexColors roughness={0.56} sheen={0.22} sheenRoughness={0.6} sheenColor="#C99A84" specularIntensity={0.5} />
    </mesh>
  );
}

function Cloth({ geometry, color, roughness = 0.92 }) {
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial color={color} vertexColors roughness={roughness} />
    </mesh>
  );
}

export default function AvatarFigure({ customization, yaw = 0, clothing = { sleeves: 'short', bottoms: 'long', layer: false } }) {
  const [figure, setFigure] = useState(null);
  const [failure, setFailure] = useState(null);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    let active = true;
    loadAvatar().then((loaded) => { if (active) setFigure(loaded); }, (error) => { if (active) setFailure(error); });
    return () => { active = false; };
  }, []);
  useEffect(() => { invalidate(); }, [figure, invalidate]);
  if (failure) throw failure;
  if (!figure) return null;

  const skin = SKIN_COLOR[customization.skinTone];
  const hair = HAIR_COLOR[customization.hairColor];
  const top = OUTFIT_COLOR[customization.outfitColor];
  const longSleeves = clothing.sleeves === 'long' || clothing.layer;
  const [scaleX, scaleY, scaleZ] = FRAME_SCALE[customization.bodyFrame];
  const [eyeX, eyeY, eyeZ] = figure.eyeCenter;

  return (
    <group rotation={[0, yaw, 0]} position={[0, figure.floorY * (1 - scaleY), 0]} scale={[scaleX, scaleY, scaleZ]}>
      <mesh geometry={figure.shadow} position={[0, figure.floorY + 0.003, 0.05]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.52, 0.42, 1]} renderOrder={1}>
        <meshBasicMaterial color="#26302A" vertexColors transparent opacity={0.5} depthWrite={false} toneMapped={false} />
      </mesh>

      <Skin geometry={figure.head} color={skin} />
      <Skin geometry={longSleeves ? figure.wrists : figure.arms} color={skin} />
      {clothing.bottoms === 'short' ? <Skin geometry={figure.legs} color={skin} /> : null}
      {[-1, 1].map((side) => (
        <mesh key={side} geometry={figure.eye} position={[side * eyeX, eyeY, eyeZ]}>
          <meshPhysicalMaterial vertexColors roughness={0.12} clearcoat={1} clearcoatRoughness={0.05} />
        </mesh>
      ))}
      <Cloth geometry={figure.brows} color={hair} roughness={0.8} />
      <Cloth geometry={figure[HAIR_PART[customization.hairStyle]]} color={hair} roughness={0.68} />

      {clothing.layer ? <Cloth geometry={figure.jacket} color="#A39D8E" /> : null}
      <Cloth geometry={clothing.layer || !longSleeves ? figure.tee : figure.longTee} color={top} />
      <Cloth geometry={clothing.bottoms === 'short' ? figure.shorts : figure.pants} color="#454D4B" />
      <Cloth geometry={figure.shoes} color="#EEECE5" roughness={0.75} />
      <Cloth geometry={figure.soles} color="#F6F4EE" roughness={0.7} />
    </group>
  );
}
