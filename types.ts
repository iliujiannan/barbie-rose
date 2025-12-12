
import * as THREE from 'three';
import React from 'react';

export type TreeState = 'CHAOS' | 'FORMED';

export interface TreeColors {
  bottom: string;
  top: string;
}

export interface HandGesture {
  gesture: 'OPEN' | 'CLOSED' | 'GRAB' | 'NONE';
  position: { x: number; y: number }; // Normalized -1 to 1
  isDetected: boolean;
}

// Augment the JSX namespace to include Three.js elements used by @react-three/fiber
// We augment both the global JSX and React.JSX namespaces to ensure compatibility 
// with different TypeScript and React versions.

declare global {
  namespace JSX {
    interface IntrinsicElements {
      // Core
      group: any;
      mesh: any;
      points: any;
      instancedMesh: any;
      primitive: any;
      
      // Lights
      ambientLight: any;
      pointLight: any;
      spotLight: any;
      directionalLight: any;
      
      // Geometries
      bufferGeometry: any;
      boxGeometry: any;
      planeGeometry: any;
      sphereGeometry: any;
      torusKnotGeometry: any;
      extrudeGeometry: any;
      tubeGeometry: any;
      circleGeometry: any;
      
      // Materials
      meshStandardMaterial: any;
      meshBasicMaterial: any;
      shaderMaterial: any;

      // Attributes
      bufferAttribute: any;
      
      // Catch-all
      [elemName: string]: any;
    }
  }
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      // Core
      group: any;
      mesh: any;
      points: any;
      instancedMesh: any;
      primitive: any;
      
      // Lights
      ambientLight: any;
      pointLight: any;
      spotLight: any;
      directionalLight: any;
      
      // Geometries
      bufferGeometry: any;
      boxGeometry: any;
      planeGeometry: any;
      sphereGeometry: any;
      torusKnotGeometry: any;
      extrudeGeometry: any;
      tubeGeometry: any;
      circleGeometry: any;
      
      // Materials
      meshStandardMaterial: any;
      meshBasicMaterial: any;
      shaderMaterial: any;

      // Attributes
      bufferAttribute: any;
      
      // Catch-all
      [elemName: string]: any;
    }
  }
}
