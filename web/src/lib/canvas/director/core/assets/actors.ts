import type { Entity } from '../model';
import { findAsset, isAnimalAsset } from '../asset-catalog';
import { makeHuman } from './humanoid';
import { animateHuman } from './human-animation';
import { makeQuadruped } from './quadruped';
import { makeCreature } from './creatures';
import { poseAnimal } from './rig-pose';
import type { Rig } from './human-legacy';

export const isQuadruped = (e: Pick<Entity, 'asset'>) => findAsset(e.asset)?.capabilities?.rig === 'quadruped';
export function makeActor(e: Entity): Rig { return isQuadruped(e) ? makeQuadruped(e) : isAnimalAsset(e.asset) ? makeCreature(e) : makeHuman(e); }
export function animateActor(rig: Rig, e: Entity, time: number) {
    if (isAnimalAsset(e.asset)) poseAnimal(rig, e, time);
    else animateHuman(rig, e, time);
}
