import { lazy } from 'react';

/**
 * Each scene is its own chunk. Three.js is downloaded only when a page that shows
 * that scene is opened, and the shared three/ code is reused across chunks.
 */
export const DashboardScene3D = lazy(() => import('./scenes/DashboardScene3D'));
export const FindingsScene3D = lazy(() => import('./scenes/FindingsScene3D'));
export const WatchScene3D = lazy(() => import('./scenes/WatchScene3D'));
export const BoardScene3D = lazy(() => import('./scenes/BoardScene3D'));
export const WhatIfScene3D = lazy(() => import('./scenes/WhatIfScene3D'));
export const RovoOrb3D = lazy(() => import('./scenes/RovoOrb3D'));
export const SettingsScene3D = lazy(() => import('./scenes/SettingsScene3D'));
export const DashboardField3D = lazy(() => import('./scenes/DashboardField3D'));
export const TimelineHero3D = lazy(() => import('./scenes/TimelineHero3D'));
