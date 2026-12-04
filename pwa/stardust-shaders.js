export const AUDIO_MOTION_GLSL = `
      uniform float u_kick;
      uniform float u_body;
      uniform float u_detail;
      uniform vec2 u_shake;
      uniform float u_zoom;
      uniform float u_twist;
      uniform float u_jitter;
      vec2 rotateMotion(vec2 p, float angle) {
        float c=cos(angle),s=sin(angle);
        return vec2(c*p.x-s*p.y,s*p.x+c*p.y);
      }
`;

// Shader passes adapted from the user-provided claudio.html (2026-11-27).
// Reverse-edge smoothstep replaced with defined GLSL for the same fade direction.
export const SHARED_NOISE_GLSL = `
      float hash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * vnoise(p);
          p = rot * p * 2.04 + vec2(3.1, 1.7);
          a *= 0.5;
        }
        return v;
      }
      // 磁吸液体尖刺场（Ferrofluid Spikes）：低音增强时沿磁力角拉出顺滑的液态峰谷
      float ferroFluidField(float angle, float t, float bass, float gain) {
        float spikeA = pow(max(0.0, sin(angle * 4.0 + t * 0.55)), 3.0);
        float spikeB = pow(max(0.0, cos(angle * 7.0 - t * 0.85)), 4.0);
        return (spikeA * 0.12 + spikeB * 0.08) * (0.35 + bass * 1.35 * gain);
      }

      // 计算任意角度上的不规则撕裂半径（磁流体峰谷 + FBM 分形撕裂）
      float tearContour(float angle, float t, float baseR, float bass, float mid, float gain) {
        vec2 dir = vec2(cos(angle), sin(angle));
        float n1 = fbm(dir * 1.85 + vec2(t * 0.10, -t * 0.08));
        float n2 = fbm(dir * 4.0 - vec2(t * 0.15, t * 0.12));
        float rightBite = exp(-pow(angle - 0.18, 2.0) * 5.0) * 0.22;
        float topPeaks = exp(-pow(angle - 1.57, 2.0) * 1.8) * 0.13;
        float ferro = ferroFluidField(angle, t, bass, gain);
        return baseR * 1.48
          + (n1 - 0.48) * (0.44 + mid * 0.26 * gain)
          + (n2 - 0.50) * (0.15 + mid * 0.14 * gain)
          + topPeaks - rightBite + ferro
          + bass * 0.10 * gain
          + u_kick * (0.065 + 0.04 * cos(angle * 3.0))
          + u_body * sin(angle * 6.0 + t * 2.0) * 0.035;
      }
    `;

export const PHOTO_VERT = `
      attribute vec2 a_pos;
      void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
    `;

export const PHOTO_FRAG = `
      precision highp float;
      uniform sampler2D u_tex;
      uniform vec2 u_res;
      uniform float u_time;
      uniform float u_radius;
      uniform float u_bass;
      uniform float u_mid;
      uniform float u_gain;
      ${AUDIO_MOTION_GLSL}
      ${SHARED_NOISE_GLSL}

      void main() {
        float minDim = min(u_res.x, u_res.y) * 0.88;
        vec2 p = (gl_FragCoord.xy - u_res * 0.5 - u_shake) / (minDim * 0.5);
        p.y += 0.03;
        p = rotateMotion(p, -u_twist) / u_zoom;
        vec2 uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
          gl_FragColor = vec4(0.0);
          return;
        }

        float angle = atan(p.y, p.x);
        float dist = length(p);
        float contour = tearContour(angle, u_time, u_radius, u_bass, u_mid, u_gain);

        vec2 ripple=vec2(sin(p.y*9.0+u_time*3.0),cos(p.x*8.0-u_time*2.5))*(u_mid*0.012+u_body*0.020);
        vec3 photo = texture2D(u_tex, clamp(uv+ripple,0.0,1.0)).rgb;
        // 相片微粒遮罩（Organic Particle Dissolve Mask）：
        // 在撕裂过渡带内用细腻静态微粒场把照片边缘逐步“瓦解”成微尘，与外围点云无缝融合
        float baseFade = 1.0 - smoothstep(contour - 0.20, contour + 0.05, dist);
        vec2 microGrid = gl_FragCoord.xy * 0.45;
        float microGrain = fbm(microGrid * 0.18 + vec2(u_time * 0.05, -u_time * 0.04));
        float stipple = vnoise(microGrid * 1.65);
        float edgeZone = smoothstep(contour - 0.22, contour - 0.02, dist) * (1.0 - smoothstep(contour - 0.01, contour + 0.07, dist));
        // 液态微粒侵蚀遮罩：中心 100% 清晰，过渡带呈现丝绸般的微粒溶解感
        float particleMask = mix(baseFade, baseFade * smoothstep(0.22, 0.78, mix(microGrain, stipple, 0.55) + baseFade * 0.45), edgeZone * 0.85);
        // 边缘极微弱的液态光泽衔接
        float edgeSheen = edgeZone * smoothstep(0.55, 0.85, stipple) * (0.12 + u_bass * 0.22 * u_gain + u_detail * 0.14);
        // Premultiplied transparency: photo edges dissolve into the real white UI,
        // never into a black rectangle. Keep the center photograph's own colors.
        float alpha = clamp(particleMask + edgeSheen * 0.25, 0.0, 1.0);
        vec3 rimPhoto = mix(photo, vec3(0.04, 0.58, 0.66), min(edgeSheen, 0.18));
        gl_FragColor = vec4(rimPhoto * alpha, alpha);
      }
    `;

export const PARTICLE_VERT = `
      precision highp float;
      // a_seed: x=angle(0~2pi), y=spreadOffset(0~1), z=lifePhase(0~1), w=sizeRand(0~1)
      attribute vec4 a_seed;
      uniform sampler2D u_tex;
      uniform vec2 u_res;
      uniform float u_dpr;
      uniform float u_time;
      uniform float u_radius;
      uniform float u_bass;
      uniform float u_mid;
      uniform float u_treble;
      uniform float u_gain;
      varying vec3 v_col;
      varying float v_alpha;
      ${AUDIO_MOTION_GLSL}
      ${SHARED_NOISE_GLSL}

      void main() {
        float baseAngle = a_seed.x;
        float spread = a_seed.y;
        float lifeOffset = a_seed.z;
        float sizeRand = a_seed.w;

        // 1. 固定 GPU 粒子池，真实低音/鼓点决定激活数量，而不是播放预设喷发。
        float activeBudget = clamp(0.24 + u_bass * 0.56 + u_kick * 0.55 + u_treble * 0.12, 0.24, 1.0);
        float bassSpawnVis = (1.0 - smoothstep(activeBudget - 0.08, activeBudget + 0.04, spread));
        if (bassSpawnVis <= 0.005) {
          gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
          gl_PointSize = 0.0;
          v_alpha = 0.0;
          v_col = vec3(0.0);
          return;
        }

        // 2. 磁吸液体运动学：粒子向最近的磁流体尖刺角轻微聚拢（成束丝缕感）+ 弹性回吸
        float age = fract(lifeOffset + u_time * (0.065 + sizeRand * 0.055));
        float magnetPull = -sin(baseAngle * 4.0 + u_time * 0.55) * (0.065 + u_bass * 0.11 * u_gain) * sin(age * 3.14159);
        float angle = baseAngle + magnetPull + sin(u_time * 0.4 + lifeOffset * 6.283) * (0.012 + u_mid * 0.18 + u_body * 0.22);

        float contour = tearContour(angle, u_time, u_radius, u_bass, u_mid, u_gain);

        // 磁流体弹性曲线：前半程随低音拉出液态弧线，后半程被表面张力略微牵引回吸，形成粘稠流动感
        float elasticSurge = sin(age * 3.14159) * (0.06 + u_bass * 0.14 * u_gain);
        float drift = pow(age, 1.2) * (0.11 + spread * 0.22 + u_bass * 0.18 * u_gain) + elasticSurge;
        // 允许一部分粒子略微渗入照片边缘内部（-0.08 ~ +0.02），与照片微粒遮罩深度咬合
        float inward = (sizeRand - 0.62) * 0.11;
        float burst = u_kick * (0.08 + spread * 0.28) * (0.6 + lifeOffset * 0.4);
        float r = contour + inward + drift + burst;

        vec2 p = vec2(cos(angle), sin(angle)) * r;
        // 粘稠流体 Curl 微旋度，让相邻粒子成股流动而不是散沙
        vec2 curl = vec2(
          sin(p.y * 6.5 + u_time * 0.85) - cos(p.x * 4.5 - u_time * 0.6),
          cos(p.x * 6.5 - u_time * 0.75) + sin(p.y * 4.5 + u_time * 0.6)
        );
        p += curl * (0.004 + u_mid * 0.07 + u_body * 0.055) * (0.3 + age * 0.7);

        // 3. 采样撕裂边原图颜色与亮度，自然融合进照片色调
        vec2 sampleP = vec2(cos(angle), sin(angle)) * max(0.05, contour - 0.06);
        vec2 sampleUv = clamp(vec2(sampleP.x * 0.5 + 0.5, 0.5 - sampleP.y * 0.5), 0.0, 1.0);
        vec3 photoCol = texture2D(u_tex, sampleUv).rgb;
        float luma = dot(photoCol, vec3(0.299, 0.587, 0.114));
        float lumaGate = mix(0.36, 1.0, smoothstep(0.08, 0.50, luma));

        float env = smoothstep(0.0, 0.16, age) * (1.0 - smoothstep(0.35, 1.0, age));
        float twinkle = 0.74 + 0.26 * sin(u_time * (2.2 + sizeRand * 3.2) + lifeOffset * 25.0);
        float rimGlow = exp(-pow(age / 0.38, 2.0));

        // 白底专用青绿 → 蓝 → 紫粒子；运动仍只由真实音频能量驱动。
        float hue = clamp(sizeRand * 0.65 + age * 0.35 + u_treble * 0.15, 0.0, 1.0);
        vec3 teal = vec3(0.06, 0.55, 0.53);
        vec3 blue = vec3(0.18, 0.41, 0.72);
        vec3 violet = vec3(0.40, 0.35, 0.68);
        v_col = hue < 0.5 ? mix(teal, blue, hue * 2.0) : mix(blue, violet, (hue - 0.5) * 2.0);
        v_alpha = bassSpawnVis * env * lumaGate * twinkle * (0.30 + rimGlow * 0.38 + u_treble * 0.38 + u_detail * 0.30);

        float minDim = min(u_res.x, u_res.y) * 0.88;
        p = rotateMotion(p * u_zoom, u_twist);
        vec2 shimmer = vec2(sin(u_time*47.0 + lifeOffset*91.0), cos(u_time*61.0 + sizeRand*83.0)) * u_jitter * u_dpr;
        vec2 screenPx = u_res * 0.5 + vec2(p.x, p.y - 0.03) * (minDim * 0.5) + u_shake + shimmer;
        vec2 ndc = (screenPx / u_res) * 2.0 - 1.0;

        gl_Position = vec4(ndc, 0.0, 1.0);
        gl_PointSize = (1.3 + sizeRand * 1.9 + (u_bass + u_kick * 1.6) * rimGlow + u_detail * 0.8) * u_dpr;
      }
    `;

export const PARTICLE_FRAG = `
      precision highp float;
      varying vec3 v_col;
      varying float v_alpha;
      void main() {
        // 柔边圆点星尘：中心明亮、边缘丝滑羽化，彻底告别锯齿与噪点感
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float soft = pow(1.0 - d * 2.0, 2.2);
        gl_FragColor = vec4(v_col * soft * v_alpha, soft * v_alpha);
      }
    `;
