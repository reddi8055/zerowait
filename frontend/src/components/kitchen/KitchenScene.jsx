import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { KITCHEN_SCENE_ASSETS, SCENE_NAMES } from '@/lib/kitchenScenes';

const EMBERS = [
  { id: 1, x: '16%', delay: 0, dur: 5.2, size: 3 },
  { id: 2, x: '28%', delay: 1.1, dur: 6.1, size: 4 },
  { id: 3, x: '42%', delay: 0.6, dur: 4.8, size: 2.5 },
  { id: 4, x: '56%', delay: 1.8, dur: 5.6, size: 3.5 },
  { id: 5, x: '70%', delay: 0.3, dur: 6.4, size: 3 },
  { id: 6, x: '84%', delay: 1.4, dur: 5.0, size: 2.5 },
];

function SteamWisps({ intensity = 1, animateLoop = true, gold = false }) {
  const stroke = gold ? '#FDE68A' : '#FB923C';
  const count = intensity >= 2 ? 3 : 2;
  const xs = count === 3 ? [118, 150, 182] : [132, 168];

  return (
    <g>
      {xs.map((cx, i) => (
        <motion.path
          key={cx}
          d={`M ${cx} 122 C ${cx - 10} 102, ${cx + 12} 84, ${cx - 4} 64 C ${cx - 14} 50, ${cx + 8} 36, ${cx + 2} 22`}
          fill="none"
          stroke={stroke}
          strokeWidth={intensity >= 2 ? 2.4 : 1.8}
          strokeLinecap="round"
          initial={{ opacity: 0.2, pathLength: 0.55 }}
          animate={
            animateLoop
              ? {
                  opacity: [0.1, 0.55, 0.08],
                  y: [4, -14, -24],
                  pathLength: [0.4, 0.95, 0.6],
                }
              : { opacity: 0.28, y: 0, pathLength: 0.8 }
          }
          transition={
            animateLoop
              ? {
                  duration: 2.8 + i * 0.45,
                  delay: i * 0.5,
                  repeat: Infinity,
                  ease: 'easeInOut',
                }
              : { duration: 0.4 }
          }
        />
      ))}
    </g>
  );
}

function PendingTicketSvg({ animateLoop }) {
  return (
    <svg viewBox="0 0 300 200" className="w-full h-full max-w-[320px]" aria-hidden="true">
      <defs>
        <linearGradient id="zwTicketBg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#27272A" />
          <stop offset="100%" stopColor="#18181B" />
        </linearGradient>
        <linearGradient id="zwTicketGlow" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#F97316" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#F97316" stopOpacity="0" />
        </linearGradient>
      </defs>
      <circle cx="150" cy="100" r="78" fill="url(#zwTicketGlow)" opacity="0.55" />
      <motion.g
        animate={animateLoop ? { y: [-3, 3, -3] } : { y: 0 }}
        transition={animateLoop ? { duration: 4.5, repeat: Infinity, ease: 'easeInOut' } : undefined}
      >
        <rect x="86" y="32" width="128" height="136" rx="14" fill="url(#zwTicketBg)" stroke="#3F3F46" strokeWidth="1.5" />
        <circle cx="86" cy="72" r="6" fill="#121316" />
        <circle cx="214" cy="72" r="6" fill="#121316" />
        <line x1="98" y1="72" x2="202" y2="72" stroke="#3F3F46" strokeDasharray="4 4" />
        <circle cx="110" cy="52" r="5" fill="#F97316" />
        <rect x="122" y="48" width="68" height="7" rx="3.5" fill="#F4F4F5" opacity="0.85" />
        <rect x="104" y="88" width="92" height="7" rx="3.5" fill="#71717A" />
        <rect x="104" y="106" width="70" height="7" rx="3.5" fill="#52525B" />
        <rect x="104" y="124" width="84" height="7" rx="3.5" fill="#52525B" />
        <rect x="104" y="144" width="46" height="8" rx="4" fill="#F97316" opacity="0.7" />
        {animateLoop && (
          <motion.rect
            x="96"
            y="84"
            width="108"
            height="14"
            rx="6"
            fill="#F97316"
            opacity="0.16"
            animate={{ y: [0, 56, 0] }}
            transition={{ duration: 3.4, repeat: Infinity, ease: 'easeInOut' }}
          />
        )}
      </motion.g>
    </svg>
  );
}

function AcceptedPrepSvg({ animateLoop }) {
  return (
    <svg viewBox="0 0 300 200" className="w-full h-full max-w-[320px]" aria-hidden="true">
      <defs>
        <radialGradient id="zwBoardGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#F97316" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#F97316" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="150" cy="105" r="85" fill="url(#zwBoardGlow)" />
      {/* Dark chef prep surface */}
      <ellipse cx="150" cy="112" rx="86" ry="52" fill="#1F1D1B" stroke="#3F3F46" strokeWidth="1.5" />
      <ellipse cx="150" cy="112" rx="68" ry="38" fill="none" stroke="#F97316" strokeWidth="1" strokeDasharray="5 6" opacity="0.45" />

      {/* Center prep vessel */}
      <motion.g
        animate={animateLoop ? { scale: [0.98, 1.03, 0.98] } : { scale: 1 }}
        transition={animateLoop ? { duration: 4, repeat: Infinity, ease: 'easeInOut' } : undefined}
        style={{ transformOrigin: '150px 112px' }}
      >
        <circle cx="150" cy="112" r="24" fill="#27272A" stroke="#FB923C" strokeWidth="2" />
        <circle cx="150" cy="112" r="14" fill="#F97316" opacity="0.24" />
      </motion.g>

      {/* Assembling herbs & aromatic spice spheres */}
      <motion.g
        animate={animateLoop ? { rotate: [0, 360] } : { rotate: 0 }}
        transition={animateLoop ? { duration: 22, repeat: Infinity, ease: 'linear' } : undefined}
        style={{ transformOrigin: '150px 112px' }}
      >
        <circle cx="102" cy="96" r="6" fill="#FB923C" />
        <circle cx="198" cy="126" r="5" fill="#F59E0B" />
        <path d="M192 84 C204 80 208 92 196 96 C188 94 186 86 192 84 Z" fill="#4ADE80" opacity="0.85" />
        <path d="M104 132 C94 128 96 116 108 118 C114 122 112 130 104 132 Z" fill="#22C55E" opacity="0.8" />
      </motion.g>
    </svg>
  );
}

function CookingEarlySvg({ animateLoop }) {
  return (
    <svg viewBox="0 0 300 200" className="w-full h-full max-w-[320px]" aria-hidden="true">
      <SteamWisps intensity={1} animateLoop={animateLoop} />
      {/* Burner flames underneath pan */}
      <motion.g
        animate={animateLoop ? { scaleY: [0.9, 1.18, 0.95], opacity: [0.75, 1, 0.8] } : { scaleY: 1, opacity: 0.85 }}
        transition={animateLoop ? { duration: 0.75, repeat: Infinity, ease: 'easeInOut' } : undefined}
        style={{ transformOrigin: '150px 162px' }}
      >
        <path d="M122 162 Q130 144 138 162" fill="#EA580C" />
        <path d="M140 162 Q150 138 160 162" fill="#F97316" />
        <path d="M162 162 Q170 144 178 162" fill="#FBBF24" />
      </motion.g>
      <line x1="106" y1="164" x2="194" y2="164" stroke="#52525B" strokeWidth="4" strokeLinecap="round" />

      {/* Heated skillet */}
      <path d="M78 134 L216 134 C216 146 202 152 150 152 C98 152 84 146 78 134 Z" fill="#27272A" stroke="#52525B" strokeWidth="2" />
      <line x1="214" y1="138" x2="262" y2="128" stroke="#71717A" strokeWidth="6" strokeLinecap="round" />

      {/* Fresh ingredients gently dropping into warm oil */}
      {[124, 150, 174].map((x, idx) => (
        <motion.circle
          key={x}
          cx={x}
          cy={124}
          r={idx === 1 ? 6 : 5}
          fill={idx === 0 ? '#F97316' : idx === 1 ? '#4ADE80' : '#FBBF24'}
          animate={animateLoop ? { y: [-24, 4, 4], opacity: [0, 1, 0.25] } : { y: 4, opacity: 0.9 }}
          transition={
            animateLoop
              ? { duration: 2.1, delay: idx * 0.45, repeat: Infinity, ease: 'easeIn' }
              : undefined
          }
        />
      ))}
    </svg>
  );
}

function CookingMiddleSvg({ animateLoop }) {
  return (
    <svg viewBox="0 0 300 200" className="w-full h-full max-w-[320px]" aria-hidden="true">
      <SteamWisps intensity={2} animateLoop={animateLoop} />
      {/* Active burner glow */}
      <motion.ellipse
        cx="148"
        cy="158"
        rx="58"
        ry="10"
        fill="#F97316"
        opacity="0.35"
        animate={animateLoop ? { opacity: [0.28, 0.55, 0.28], rx: [52, 64, 52] } : undefined}
        transition={animateLoop ? { duration: 1.2, repeat: Infinity, ease: 'easeInOut' } : undefined}
      />

      {/* Sauté pan toss */}
      <motion.g
        animate={animateLoop ? { y: [0, -10, 0], rotate: [0, -5, 0] } : { y: 0, rotate: 0 }}
        transition={animateLoop ? { duration: 1.8, repeat: Infinity, ease: 'easeInOut' } : undefined}
        style={{ transformOrigin: '235px 136px' }}
      >
        <path d="M76 132 L212 132 C208 148 192 154 144 154 C96 154 80 148 76 132 Z" fill="#18181B" stroke="#FB923C" strokeWidth="2" />
        <line x1="210" y1="136" x2="262" y2="124" stroke="#A1A1AA" strokeWidth="6" strokeLinecap="round" />

        {/* Tossed morsels & sauce arc */}
        <motion.path
          d="M112 126 Q146 84 182 124"
          fill="none"
          stroke="#FB923C"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray="6 6"
          animate={animateLoop ? { opacity: [0.35, 0.9, 0.35] } : { opacity: 0.6 }}
          transition={animateLoop ? { duration: 1.8, repeat: Infinity } : undefined}
        />
        <motion.circle
          cx="126"
          cy="116"
          r="6"
          fill="#F59E0B"
          animate={animateLoop ? { y: [6, -24, 6], x: [0, 8, 0] } : { y: -8 }}
          transition={animateLoop ? { duration: 1.8, repeat: Infinity, ease: 'easeOut' } : undefined}
        />
        <motion.circle
          cx="154"
          cy="114"
          r="5"
          fill="#EA580C"
          animate={animateLoop ? { y: [8, -32, 8], x: [0, -6, 0] } : { y: -12 }}
          transition={animateLoop ? { duration: 1.8, delay: 0.15, repeat: Infinity, ease: 'easeOut' } : undefined}
        />
        <motion.circle
          cx="176"
          cy="120"
          r="4.5"
          fill="#4ADE80"
          animate={animateLoop ? { y: [4, -22, 4] } : { y: -6 }}
          transition={animateLoop ? { duration: 1.8, delay: 0.25, repeat: Infinity, ease: 'easeOut' } : undefined}
        />
      </motion.g>
    </svg>
  );
}

function CookingFinishSvg({ animateLoop }) {
  return (
    <svg viewBox="0 0 300 200" className="w-full h-full max-w-[320px]" aria-hidden="true">
      <SteamWisps intensity={2} animateLoop={animateLoop} gold />
      {/* Warm porcelain plating bowl */}
      <ellipse cx="150" cy="142" rx="84" ry="20" fill="#27272A" stroke="#52525B" strokeWidth="1.5" />
      <ellipse cx="150" cy="138" rx="66" ry="14" fill="#18181B" stroke="#FB923C" strokeWidth="1.2" opacity="0.8" />
      {/* Plated center */}
      <ellipse cx="150" cy="134" rx="40" ry="11" fill="#F97316" opacity="0.35" />

      {/* Animated sauce drizzle */}
      <motion.path
        d="M114 134 C132 124 148 144 166 130 C176 122 184 132 188 134"
        fill="none"
        stroke="#FDBA74"
        strokeWidth="3"
        strokeLinecap="round"
        animate={animateLoop ? { pathLength: [0.1, 1, 1], opacity: [0.4, 1, 0.7] } : { pathLength: 1 }}
        transition={animateLoop ? { duration: 3, repeat: Infinity, ease: 'easeInOut' } : undefined}
      />

      {/* Micro-garnish settling gently */}
      <motion.path
        d="M148 118 C156 108 166 116 154 126 C144 126 144 120 148 118 Z"
        fill="#4ADE80"
        animate={animateLoop ? { y: [-12, 2, 0], opacity: [0.3, 1, 0.95] } : { y: 0 }}
        transition={animateLoop ? { duration: 2.8, repeat: Infinity, ease: 'easeInOut' } : undefined}
      />
    </svg>
  );
}

function ReadyClocheSvg({ animateLoop }) {
  return (
    <svg viewBox="0 0 300 200" className="w-full h-full max-w-[320px]" aria-hidden="true">
      <defs>
        <radialGradient id="zwGoldenReveal" cx="50%" cy="62%" r="50%">
          <stop offset="0%" stopColor="#FBBF24" stopOpacity="0.45" />
          <stop offset="65%" stopColor="#F97316" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#F97316" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="150" cy="126" r="88" fill="url(#zwGoldenReveal)" />
      <SteamWisps intensity={2} animateLoop={animateLoop} gold />

      {/* Illuminated plated dish */}
      <ellipse cx="150" cy="148" rx="84" ry="18" fill="#3F3F46" stroke="#FBBF24" strokeWidth="1.5" />
      <ellipse cx="150" cy="144" rx="56" ry="12" fill="#F97316" opacity="0.55" />
      <ellipse cx="150" cy="142" rx="34" ry="8" fill="#FDE68A" opacity="0.7" />

      {/* Cloche lifting reveal */}
      <motion.g
        initial={{ y: 0, opacity: 1 }}
        animate={animateLoop ? { y: [0, -34, -30], opacity: [1, 0.92, 0.92] } : { y: -30, opacity: 0.92 }}
        transition={{ duration: 1.8, ease: 'easeOut' }}
      >
        <path
          d="M84 134 C84 86 112 66 150 66 C188 66 216 86 216 134 Z"
          fill="#27272A"
          stroke="#FDE68A"
          strokeWidth="2"
        />
        <circle cx="150" cy="59" r="7" fill="#FBBF24" />
        <path d="M104 116 C112 88 128 76 146 74" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" opacity="0.35" />
      </motion.g>
    </svg>
  );
}

function ServedPlateSvg({ animateLoop }) {
  return (
    <svg viewBox="0 0 300 200" className="w-full h-full max-w-[320px]" aria-hidden="true">
      <defs>
        <radialGradient id="zwCalmGlow" cx="50%" cy="56%" r="48%">
          <stop offset="0%" stopColor="#22C55E" stopOpacity="0.22" />
          <stop offset="70%" stopColor="#F97316" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="150" cy="112" r="86" fill="url(#zwCalmGlow)" />
      <SteamWisps intensity={1} animateLoop={animateLoop} gold />

      <ellipse cx="150" cy="136" rx="84" ry="22" fill="#27272A" stroke="#52525B" strokeWidth="2" />
      <ellipse cx="150" cy="133" rx="60" ry="15" fill="#18181B" stroke="#FBBF24" strokeWidth="1" opacity="0.7" />
      <ellipse cx="150" cy="130" rx="38" ry="10" fill="#F97316" opacity="0.45" />
      <path d="M148 118 C158 110 166 118 154 125 C144 125 144 120 148 118 Z" fill="#4ADE80" opacity="0.9" />
    </svg>
  );
}

function FallbackVectorScene({ sceneType, animateLoop }) {
  switch (sceneType) {
    case SCENE_NAMES.PENDING:
      return <PendingTicketSvg animateLoop={animateLoop} />;
    case SCENE_NAMES.ACCEPTED:
      return <AcceptedPrepSvg animateLoop={animateLoop} />;
    case SCENE_NAMES.COOKING_EARLY:
      return <CookingEarlySvg animateLoop={animateLoop} />;
    case SCENE_NAMES.COOKING_MIDDLE:
      return <CookingMiddleSvg animateLoop={animateLoop} />;
    case SCENE_NAMES.COOKING_FINISH:
      return <CookingFinishSvg animateLoop={animateLoop} />;
    case SCENE_NAMES.READY:
      return <ReadyClocheSvg animateLoop={animateLoop} />;
    case SCENE_NAMES.SERVED:
      return <ServedPlateSvg animateLoop={animateLoop} />;
    default:
      return <AcceptedPrepSvg animateLoop={animateLoop} />;
  }
}

export default function KitchenScene({
  sceneType = SCENE_NAMES.PENDING,
  reducedMotion = false,
  paused = false,
  videoAssets = KITCHEN_SCENE_ASSETS,
}) {
  const [failedVideoKey, setFailedVideoKey] = useState('');
  const assetCfg = videoAssets?.[sceneType] || KITCHEN_SCENE_ASSETS[sceneType];
  const videoSrc = assetCfg?.videoSrc && failedVideoKey !== sceneType ? assetCfg.videoSrc : null;
  const animateLoop = !reducedMotion && !paused;

  return (
    <div className="relative w-full h-56 sm:h-64 md:h-72 rounded-2xl overflow-hidden bg-gradient-to-br from-[#0F1014] via-[#181512] to-[#0B0C0F] border border-white/10 flex items-center justify-center">
      {/* Ambient thermal gradient backdrop */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            sceneType === SCENE_NAMES.READY
              ? 'radial-gradient(circle at 50% 62%, rgba(251,191,36,0.20), transparent 65%)'
              : sceneType === SCENE_NAMES.SERVED
              ? 'radial-gradient(circle at 50% 58%, rgba(34,197,94,0.14), transparent 65%)'
              : 'radial-gradient(circle at 50% 60%, rgba(249,115,22,0.18), transparent 68%)',
        }}
      />

      {/* Ambient floating ember particles (GPU transform + opacity only) */}
      {animateLoop && (
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          {EMBERS.map((ember) => (
            <motion.span
              key={ember.id}
              style={{
                left: ember.x,
                bottom: '12%',
                width: ember.size,
                height: ember.size,
              }}
              className="absolute rounded-full bg-orange-400/50"
              animate={{
                y: [0, -135],
                opacity: [0, 0.75, 0],
                scale: [0.8, 1.15, 0.5],
              }}
              transition={{
                duration: ember.dur,
                delay: ember.delay,
                repeat: Infinity,
                ease: 'easeOut',
              }}
            />
          ))}
        </div>
      )}

      {/* Smooth scene crossfade without stalling when backgrounded or reduced-motion */}
      <AnimatePresence mode="sync">
        <motion.div
          key={sceneType}
          initial={animateLoop ? { opacity: 0, scale: 0.98 } : false}
          animate={{ opacity: 1, scale: 1 }}
          exit={animateLoop ? { opacity: 0 } : { opacity: 0, transition: { duration: 0 } }}
          transition={{ duration: animateLoop ? 0.65 : 0, ease: 'easeInOut' }}
          className="relative z-10 w-full h-full flex items-center justify-center p-4"
        >
          {videoSrc ? (
            <video
              src={videoSrc}
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
              onError={() => setFailedVideoKey(sceneType)}
              className="w-full h-full object-cover rounded-xl"
            />
          ) : (
            <FallbackVectorScene sceneType={sceneType} animateLoop={animateLoop} />
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

