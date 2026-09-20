import type { Entity } from '../model';
import { findAsset } from '../asset-catalog';
import { makeProp as makeLegacyProp } from './props-legacy';
import { makeShape } from './shapes';
import { makeFurniture } from './furniture/index';
import { makeHandProp } from './hand-props';
import { makeArchitecture } from './architecture';
import { makeCirculation } from './circulation';
import { makeRoad } from './roads';
import { makePlant } from './plants';
import { makeTerrain } from './terrain';
import { makeBuilding } from './buildings';
import { makeIndustrial } from './industrial';
import { makeThemed } from './themed';
import { makeVehicle } from './vehicles';
import { makeRoomPart } from './room-part';
import { makeVisual } from '../visuals/runtime';
import { makeLight } from '../lighting/runtime';

export function makeProp(e: Entity) {
    if(e.visual||e.field||e.warp)return makeVisual(e);
    if (e.light) return makeLight(e);
    if (e.asset === 'room-part') return makeRoomPart(e);
    if (findAsset(e.asset)?.family === 'industrial-v1') return makeIndustrial(e);
    if (findAsset(e.asset)?.family === 'themed-v1') return makeThemed(e);
    if (findAsset(e.asset)?.family === 'vehicle-v1') return makeVehicle(e);
    if (findAsset(e.asset)?.family === 'plant-v1') return makePlant(e);
    if (findAsset(e.asset)?.family === 'terrain-v1') return makeTerrain(e);
    if (findAsset(e.asset)?.family === 'building-v1') return makeBuilding(e);
    if (findAsset(e.asset)?.family === 'architecture-v1') return makeArchitecture(e);
    if (findAsset(e.asset)?.family === 'circulation-v1') return makeCirculation(e);
    if (findAsset(e.asset)?.family === 'road-v1') return makeRoad(e);
    if (findAsset(e.asset)?.family === 'shape-v1') return makeShape(e);
    if (findAsset(e.asset)?.family === 'furniture-v1') return makeFurniture(e);
    if (findAsset(e.asset)?.family === 'hand-prop-v1') return makeHandProp(e);
    return makeLegacyProp(e);
}
