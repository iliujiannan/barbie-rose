
import React, { useMemo, useRef, useLayoutEffect } from 'react';
import { useFrame, useLoader } from '@react-three/fiber';
import * as THREE from 'three';
import { lerp, randomVector3 } from '../utils/math';

interface OrnamentData {
  chaosPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  rotation: THREE.Euler;
  color: THREE.Color;
  targetScale: THREE.Vector3;
  chaosScale: THREE.Vector3;
  chaosTilt: number;
}

interface OrnamentsProps {
  mixFactor: number;
  type: 'BALL' | 'BOX' | 'STAR' | 'CANDY' | 'CRYSTAL' | 'PHOTO';
  count: number;
  colors?: string[];
  scale?: number;
  userImages?: string[];
  signatureText?: string;
  zoomedIndex?: number | null;
}

// --- Procedural Geometry Generators ---

const createCandyCaneGeometry = () => {
    const path = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -1.0, 0),
        new THREE.Vector3(0, 0.5, 0),
        new THREE.Vector3(0.1, 0.8, 0),
        new THREE.Vector3(0.4, 0.9, 0),
        new THREE.Vector3(0.6, 0.6, 0) 
    ]);
    const geometry = new THREE.TubeGeometry(path, 32, 0.12, 8, false);
    geometry.center(); 
    return geometry;
};

const createStarGeometry = (points: number, outerRadius: number, innerRadius: number, depth: number) => {
    const shape = new THREE.Shape();
    const step = (Math.PI * 2) / (points * 2);
    shape.moveTo(0, outerRadius);
    for(let i = 0; i < points * 2; i++) {
        const radius = (i % 2 === 0) ? outerRadius : innerRadius;
        const angle = i * step;
        shape.lineTo(Math.sin(angle) * radius, Math.cos(angle) * radius);
    }
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: depth,
        bevelEnabled: true,
        bevelThickness: 0.05,
        bevelSize: 0.05,
        bevelSegments: 2
    });
    geometry.center();
    return geometry;
};

const generateCandyStripeTexture = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#cc0000'; 
    for (let i = -128; i < 256; i += 42) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 20, 0);
        ctx.lineTo(i + 20 + 128, 128);
        ctx.lineTo(i + 128, 128);
        ctx.closePath();
        ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 1); 
    return tex;
}

const generateSignatureTexture = (text: string) => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!text) return new THREE.CanvasTexture(canvas);
    ctx.fillStyle = '#111111';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = "bold 60px 'Monsieur La Doulaise', cursive";
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
}

// --- Photo Frame Component with Dynamic Zoom ---
const PhotoFrameMesh: React.FC<{
    item: OrnamentData;
    mixFactor: number;
    texture: THREE.Texture;
    signatureTexture?: THREE.Texture | null;
    isZoomed?: boolean;
    hasActiveZoom?: boolean;
}> = ({ item, mixFactor, texture, signatureTexture, isZoomed, hasActiveZoom }) => {
    const groupRef = useRef<THREE.Group>(null);
    const innerRef = useRef<THREE.Group>(null); 
    const photoMatRef = useRef<THREE.MeshStandardMaterial>(null);
    const frameMatRef = useRef<THREE.MeshStandardMaterial>(null);
    
    // Animation States
    const currentMixRef = useRef(1);
    const zoomProgressRef = useRef(0);
    const dimProgressRef = useRef(0);
    
    // Helper Vectors (Reuse to avoid GC)
    const vecPos = useMemo(() => new THREE.Vector3(), []);
    const vecScale = useMemo(() => new THREE.Vector3(), []);
    const vecRot = useMemo(() => new THREE.Quaternion(), []);
    const dummyObj = useMemo(() => new THREE.Object3D(), []);
    const worldPos = useMemo(() => new THREE.Vector3(), []);
    
    // Constants
    const ZOOM_DIST = 14; // Distance from camera when held

    const { frameArgs, photoArgs, photoPos, textPos, textArgs, frameHeight } = useMemo(() => {
        const img = texture.image as any;
        const width = img?.width || 1;
        const height = img?.height || 1;
        const aspect = width / height;

        const maxSize = 0.85;
        let pw, ph;

        if (aspect >= 1) {
            pw = maxSize;
            ph = maxSize / aspect;
        } else {
            ph = maxSize;
            pw = maxSize * aspect;
        }

        const mSide = 0.08;
        const mTop = 0.08;
        const mBottom = 0.20;

        const fw = pw + mSide * 2;
        const fh = ph + mTop + mBottom; // Total physical height of the frame model
        const py = (fh / 2) - mTop - (ph / 2);
        const ty = -(fh / 2) + (mBottom / 2);

        // THICKNESS ADJUSTMENT: Thinner profile (0.015)
        const thickness = 0.015;
        const planeOffset = thickness / 2 + 0.002; // Just slightly above the face

        return {
            frameArgs: [fw, fh, thickness] as [number, number, number],
            photoArgs: [pw, ph] as [number, number],
            photoPos: [0, py, planeOffset] as [number, number, number],
            textPos: [0, ty, planeOffset] as [number, number, number],
            textArgs: [fw, mBottom] as [number, number],
            frameHeight: fh
        };
    }, [texture]);

    useFrame((state, delta) => {
        if (!groupRef.current || !innerRef.current) return;
        
        const speed = 2.0 * delta;
        const zoomSpeed = 4.0 * delta; 

        // 1. Physics State (Tree vs Chaos)
        currentMixRef.current = lerp(currentMixRef.current, mixFactor, speed);
        const t = currentMixRef.current;
        
        // Calculate Base Position/Scale (Tree or Chaos)
        const standardPos = new THREE.Vector3();
        standardPos.lerpVectors(item.chaosPos, item.targetPos, t);
        
        const standardScale = new THREE.Vector3();
        standardScale.lerpVectors(item.chaosScale, item.targetScale, t);
        
        // Responsive correction for base scale
        const { width: vw } = state.viewport;
        const responsiveBaseScale = vw < 22 ? 0.6 : 1.0;
        standardScale.multiplyScalar(responsiveBaseScale);

        // 1.5 Dimming (Shrink non-selected photos when one is active)
        const targetDim = (hasActiveZoom && !isZoomed) ? 1.0 : 0.0;
        dimProgressRef.current = lerp(dimProgressRef.current, targetDim, delta * 3.0);
        // If dimmed, reduce scale to 50%
        const dimFactor = 1.0 - (dimProgressRef.current * 0.5);
        standardScale.multiplyScalar(dimFactor);

        // 2. Zoom State
        const targetZoom = isZoomed ? 1.0 : 0.0;
        zoomProgressRef.current = lerp(zoomProgressRef.current, targetZoom, zoomSpeed);
        const z = zoomProgressRef.current;

        // 3. Zoom Calculations (Camera Relative)
        // Only calculate if needed to save perf
        let zoomPos = standardPos.clone();
        let zoomRot = new THREE.Quaternion();
        let zoomScaleVec = standardScale.clone();

        if (z > 0.001) {
            const camera = state.camera;
            
            // A. Position: Convert World Camera target to Local Space of the Tree
            // This ensures if the tree rotates, the photo position updates to stay in front of camera
            
            // 1. Calculate desired world position (in front of camera)
            const camDir = new THREE.Vector3(0, 0, -1);
            camDir.applyQuaternion(camera.quaternion);
            worldPos.copy(camera.position).add(camDir.multiplyScalar(ZOOM_DIST));
            
            // 2. Convert World to Local (relative to parent group)
            if (groupRef.current.parent) {
                // We use the temporary vector to avoid mutating worldPos if used elsewhere
                const localTarget = worldPos.clone();
                groupRef.current.parent.worldToLocal(localTarget);
                zoomPos.copy(localTarget);
            }
            
            // B. Rotation: Inverse of parent rotation to face camera
            // Or simpler: Camera Quaternion * Parent Inverse World Quaternion
            if (groupRef.current.parent) {
                const parentQuat = new THREE.Quaternion();
                groupRef.current.parent.getWorldQuaternion(parentQuat);
                const invParent = parentQuat.invert();
                
                zoomRot.copy(camera.quaternion).premultiply(invParent);
            } else {
                zoomRot.copy(camera.quaternion);
            }
            
            // C. Scale: 1/4 of Screen Area (approx 0.5 of Height)
            // Frustum Height at distance D = 2 * D * tan(fov/2)
            const fovRad = THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov);
            const visibleHeight = 2 * ZOOM_DIST * Math.tan(fovRad / 2);
            
            // 0.5 of height results in 0.25 of area (1/4 screen)
            const desiredPhysicalHeight = visibleHeight * 0.5; 
            const requiredScale = desiredPhysicalHeight / frameHeight;
            
            zoomScaleVec.set(requiredScale, requiredScale, requiredScale);
        }

        // 4. Blend States
        
        // Position
        vecPos.lerpVectors(standardPos, zoomPos, z);
        groupRef.current.position.copy(vecPos);
        
        // Scale
        vecScale.lerpVectors(standardScale, zoomScaleVec, z);
        groupRef.current.scale.copy(vecScale);
        
        // Rotation (Quaternion Slerp)
        // Calculate Standard Rotation first
        dummyObj.position.copy(standardPos);
        dummyObj.scale.set(1,1,1);
        
        if (t > 0.8) {
            // Formed: Face center
            dummyObj.lookAt(0, standardPos.y, 0);
            dummyObj.rotateY(Math.PI);
        } else {
            // Chaos: Face camera loosely or random
            dummyObj.lookAt(state.camera.position);
        }
        
        const standardRot = dummyObj.quaternion.clone();
        // Add chaos tilt if not formed
        if (t <= 0.8) {
             const tiltQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, item.chaosTilt));
             standardRot.multiply(tiltQ);
        }

        // If zoomed, inner rotation should be zeroed out
        innerRef.current.rotation.z = lerp(innerRef.current.rotation.z, 0, z);

        vecRot.slerpQuaternions(standardRot, zoomRot, z);
        groupRef.current.quaternion.copy(vecRot);

        // 5. Material Effects (Highlight)
        if (photoMatRef.current && frameMatRef.current) {
             // Glow when zoomed
             photoMatRef.current.emissiveIntensity = lerp(0.25, 0.6, z);
             // Dim frame slightly to focus on photo
             frameMatRef.current.emissiveIntensity = lerp(0.6, 0.3, z);
        }
    });

    return (
        <group ref={groupRef}>
            <group ref={innerRef}>
                {/* Frame */}
                <mesh>
                    <boxGeometry args={frameArgs} />
                    <meshStandardMaterial 
                        ref={frameMatRef}
                        color="#ffffff" 
                        roughness={1.0}
                        metalness={0.0}
                        emissive="#ffffff"
                        emissiveIntensity={0.6}
                        toneMapped={false} 
                    />
                </mesh>
                {/* Photo */}
                <mesh position={photoPos}>
                    <planeGeometry args={photoArgs} />
                    <meshStandardMaterial 
                        ref={photoMatRef}
                        map={texture} 
                        emissiveMap={texture} 
                        roughness={0.4} 
                        metalness={0.0}
                        color="white"
                        emissive="white" 
                        emissiveIntensity={0.25}
                        toneMapped={false} 
                    />
                </mesh>
                {/* Signature Text Plane */}
                {signatureTexture && (
                    <mesh position={textPos}>
                        <planeGeometry args={textArgs} />
                        <meshBasicMaterial 
                            map={signatureTexture}
                            transparent={true}
                            opacity={0.85}
                            depthWrite={false}
                        />
                    </mesh>
                )}
            </group>
        </group>
    );
};

// --- Procedural Gift Box Component ---
const GiftBoxMesh: React.FC<{
    item: OrnamentData;
    mixFactor: number;
}> = ({ item, mixFactor }) => {
    const groupRef = useRef<THREE.Group>(null);
    const currentMixRef = useRef(1);
    
    const vecPos = useMemo(() => new THREE.Vector3(), []);
    const vecScale = useMemo(() => new THREE.Vector3(), []);
    
    const { ribbonMaterial } = useMemo(() => {
        const c = item.color;
        const luminance = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
        let ribColorStr = "#FFD700"; 
        if (c.b > c.r + 0.2 && c.b > c.g + 0.2) {
             ribColorStr = "#E0E0E0"; 
        } else if (luminance > 0.6) {
             ribColorStr = "#AA0000"; 
        }
        return {
            ribbonMaterial: new THREE.MeshStandardMaterial({
                color: ribColorStr,
                roughness: 0.2,
                metalness: 0.8,
                emissive: ribColorStr,
                emissiveIntensity: 0.2
            })
        }
    }, [item.color]);

    useFrame((state, delta) => {
        if (!groupRef.current) return;
        const speed = 2.0 * delta;
        currentMixRef.current = lerp(currentMixRef.current, mixFactor, speed);
        const t = currentMixRef.current;
        
        vecPos.lerpVectors(item.chaosPos, item.targetPos, t);
        groupRef.current.position.copy(vecPos);
        
        vecScale.lerpVectors(item.chaosScale, item.targetScale, t);
        groupRef.current.scale.copy(vecScale);
        
        groupRef.current.rotation.copy(item.rotation);
        
        if (t < 0.5) {
             groupRef.current.rotation.x += delta * 0.5;
             groupRef.current.rotation.y += delta * 0.5;
        }
    });

    return (
        <group ref={groupRef}>
            <mesh castShadow receiveShadow>
                <boxGeometry args={[1, 1, 1]} />
                <meshStandardMaterial color={item.color} roughness={0.4} metalness={0.1} />
            </mesh>
            <mesh scale={[0.2, 1.01, 1.01]} material={ribbonMaterial}><boxGeometry args={[1, 1, 1]} /></mesh>
            <mesh scale={[1.01, 1.01, 0.2]} material={ribbonMaterial}><boxGeometry args={[1, 1, 1]} /></mesh>
            <mesh position={[0, 0.5, 0]} rotation={[0, Math.PI / 4, 0]} material={ribbonMaterial} scale={[0.35, 0.35, 0.35]}>
                 <torusKnotGeometry args={[0.6, 0.15, 64, 8, 2, 3]} />
            </mesh>
        </group>
    );
};

const generateCardTexture = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 320;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        ctx.fillStyle = '#f0f0f0';
        ctx.fillRect(0,0, 256, 320);
        ctx.fillStyle = '#111';
        ctx.font = "20px serif";
        ctx.textAlign = "center";
        ctx.fillText("Memory", 128, 160);
    }
    return new THREE.CanvasTexture(canvas);
}

const UserPhotoOrnament: React.FC<{
    item: OrnamentData;
    mixFactor: number;
    url: string;
    signatureTexture?: THREE.Texture | null;
    isZoomed?: boolean;
    hasActiveZoom?: boolean;
}> = ({ item, mixFactor, url, signatureTexture, isZoomed, hasActiveZoom }) => {
    const texture = useLoader(THREE.TextureLoader, url);
    return <PhotoFrameMesh item={item} mixFactor={mixFactor} texture={texture} signatureTexture={signatureTexture} isZoomed={isZoomed} hasActiveZoom={hasActiveZoom} />;
};

const SuspensePhotoOrnament = (props: any) => {
     return (
        <React.Suspense fallback={
             <group position={props.item.targetPos} scale={props.item.targetScale}>
                <mesh>
                    <boxGeometry args={[1, 1.2, 0.015]} />
                    <meshStandardMaterial color="#eee" />
                </mesh>
             </group>
        }>
            <UserPhotoOrnament {...props} />
        </React.Suspense>
    )
}

const getTypeOffsetIndex = (type: string) => {
    switch(type) {
        case 'BALL': return 0;
        case 'BOX': return 1;
        case 'STAR': return 2;
        case 'CANDY': return 3;
        case 'CRYSTAL': return 4;
        case 'PHOTO': return 5;
        default: return 0;
    }
}

const Ornaments: React.FC<OrnamentsProps> = ({ mixFactor, type, count, colors, scale = 1, userImages = [], signatureText, zoomedIndex }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const currentMixRef = useRef(1);

  const candyTexture = useMemo(() => {
      if (type === 'CANDY') return generateCandyStripeTexture();
      return null;
  }, [type]);

  const signatureTexture = useMemo(() => {
      if (type === 'PHOTO' && signatureText) {
          return generateSignatureTexture(signatureText);
      }
      return null;
  }, [type, signatureText]);

  const geometry = useMemo(() => {
      switch(type) {
          case 'CANDY': return createCandyCaneGeometry();
          case 'CRYSTAL': return createStarGeometry(6, 1.0, 0.3, 0.1); 
          case 'STAR': return createStarGeometry(5, 1.0, 0.5, 0.2);
          case 'BALL': return new THREE.SphereGeometry(1, 16, 16);
          case 'BOX':
          default: return new THREE.BoxGeometry(1, 1, 1);
      }
  }, [type]);

  const data = useMemo(() => {
    const items: OrnamentData[] = [];
    const goldenAngle = Math.PI * (3 - Math.sqrt(5)); 
    const treeHeight = 18;
    const treeRadiusBase = 7.5;
    const apexY = 9; 
    const typeIndex = getTypeOffsetIndex(type);
    const angleOffset = typeIndex * (Math.PI * 2 / 6); 

    for (let i = 0; i < count; i++) {
      const progress = Math.sqrt((i + 1) / count) * 0.9; 
      const r = progress * treeRadiusBase;
      const y = apexY - progress * treeHeight;
      const theta = i * goldenAngle + angleOffset;
      const x = r * Math.cos(theta);
      const z = r * Math.sin(theta);
      const tPos = new THREE.Vector3(x, y, z);
      const pushOut = (type === 'STAR' || type === 'PHOTO') ? 1.15 : 1.08;
      tPos.multiplyScalar(pushOut);

      let cPos: THREE.Vector3;
      let chaosTilt = 0;
      
      if (type === 'PHOTO') {
          const chaosRadius = 18;
          const chaosHeightRange = 12;
          const chaosY = ((i / count) - 0.5) * chaosHeightRange;
          const chaosTheta = i * goldenAngle;
          cPos = new THREE.Vector3(chaosRadius * Math.cos(chaosTheta), chaosY, chaosRadius * Math.sin(chaosTheta));
          chaosTilt = ((i % 5) - 2) * 0.15; 
      } else {
          cPos = randomVector3(25);
      }

      const colorHex = colors ? colors[Math.floor(Math.random() * colors.length)] : '#ffffff';
      const baseScaleVec = new THREE.Vector3(1, 1, 1);
      const randScale = Math.random() * 0.4 + 0.8;
      
      if (type === 'CANDY') baseScaleVec.setScalar(0.7); 
      else if (type === 'CRYSTAL') baseScaleVec.setScalar(0.6); 
      else if (type === 'STAR') baseScaleVec.setScalar(0.7);
      else if (type === 'BOX') baseScaleVec.set(1.0+Math.random()*0.3, 0.7+Math.random()*0.4, 1.0+Math.random()*0.3);

      const targetScale = baseScaleVec.clone().multiplyScalar(scale * randScale);
      let chaosScale = targetScale.clone();
      if (type === 'PHOTO') {
          chaosScale.multiplyScalar(3.5 + Math.random() * 1.5);
      }

      items.push({
        chaosPos: cPos,
        targetPos: tPos,
        rotation: new THREE.Euler(Math.random()*Math.PI, Math.random()*Math.PI, 0),
        color: new THREE.Color(colorHex),
        targetScale: targetScale,
        chaosScale: chaosScale,
        chaosTilt: chaosTilt
      });
    }
    return items;
  }, [count, type, colors, scale]);

  const fallbackTextures = useMemo(() => {
      if (type !== 'PHOTO') return [];
      return [generateCardTexture()];
  }, [type]);

  useLayoutEffect(() => {
     if (!meshRef.current || type === 'PHOTO' || type === 'BOX') return;
     data.forEach((item, i) => {
         const color = type === 'CANDY' ? new THREE.Color('#ffffff') : item.color;
         meshRef.current!.setColorAt(i, color);
         dummy.position.copy(item.targetPos);
         dummy.scale.copy(item.targetScale);
         dummy.rotation.copy(item.rotation);
         dummy.updateMatrix();
         meshRef.current!.setMatrixAt(i, dummy.matrix);
     });
     if (meshRef.current.instanceColor) meshRef.current.instanceColor.needsUpdate = true;
     meshRef.current.instanceMatrix.needsUpdate = true;
  }, [data, type, dummy]);

  useFrame((state, delta) => {
    if (!meshRef.current || type === 'PHOTO' || type === 'BOX') return;
    const speed = 2.0 * delta;
    currentMixRef.current = lerp(currentMixRef.current, mixFactor, speed);
    const t = currentMixRef.current;
    
    const currentPos = new THREE.Vector3();
    const currentScale = new THREE.Vector3();

    data.forEach((item, i) => {
      currentPos.lerpVectors(item.chaosPos, item.targetPos, t);
      dummy.position.copy(currentPos);
      if (type === 'STAR' && t > 0.8) {
         dummy.lookAt(0, currentPos.y, 0); 
         dummy.rotateZ(Math.PI / 2); 
      } else if (type === 'CRYSTAL' && t > 0.8) {
         dummy.lookAt(0, currentPos.y, 0); 
      } else {
         dummy.rotation.copy(item.rotation);
         if (t < 0.5) {
             dummy.rotation.x += delta * 0.5;
             dummy.rotation.y += delta * 0.5;
         }
      }
      currentScale.lerpVectors(item.chaosScale, item.targetScale, t);
      dummy.scale.copy(currentScale); 
      dummy.updateMatrix();
      meshRef.current!.setMatrixAt(i, dummy.matrix);
    });
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  if (type === 'PHOTO') {
      const hasActiveZoom = zoomedIndex !== null;
      
      return (
          <group>
              {data.map((item, i) => {
                  let imgSrc: string | undefined = undefined;
                  if (userImages && userImages.length > 0) {
                      if (i < userImages.length) {
                           imgSrc = userImages[i];
                      }
                  } 
                  const fallback = fallbackTextures[i % fallbackTextures.length];
                  const isZoomed = (zoomedIndex === i);
                  
                  if (imgSrc) {
                      return <SuspensePhotoOrnament key={i} item={item} mixFactor={mixFactor} url={imgSrc} signatureTexture={signatureTexture} isZoomed={isZoomed} hasActiveZoom={hasActiveZoom} />;
                  } else {
                      return <PhotoFrameMesh key={i} item={item} mixFactor={mixFactor} texture={fallback} signatureTexture={signatureTexture} isZoomed={isZoomed} hasActiveZoom={hasActiveZoom} />;
                  }
              })}
          </group>
      )
  }

  if (type === 'BOX') {
      return (
          <group>
              {data.map((item, i) => (
                  <GiftBoxMesh key={i} item={item} mixFactor={mixFactor} />
              ))}
          </group>
      )
  }

  return (
    <instancedMesh ref={meshRef} args={[geometry, undefined, count]}>
      <meshStandardMaterial 
        map={candyTexture}
        roughness={type === 'CANDY' ? 0.2 : 0.15} 
        metalness={type === 'CRYSTAL' ? 0.9 : 0.5} 
        emissive={type === 'CRYSTAL' ? "#112244" : "#000000"}
        emissiveIntensity={0.2}
      />
    </instancedMesh>
  );
};

export default Ornaments;
