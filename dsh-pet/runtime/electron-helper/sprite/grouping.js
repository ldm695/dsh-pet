/**
 * 聚集标记与迁移资格：把聚集目标解析从动画播放状态机中分离。
 *
 * PetSprite 由 sprite.js 定义，本文件只往原型上挂方法，须在其后加载。
 * @module dsh-pet/runtime/electron-helper/sprite-grouping
 */
'use strict';

Object.assign(PetSprite.prototype, {
  /** 从手动覆盖、固定中心或持久中心中解析目标点（宠物局部虚拟桌面坐标）。 */
  groupingCenterPoint() {
    if (this.groupCenterOverride && this.groupCenterOverride.expiresAt > Date.now()) {
      return { x: toLocal(this.groupCenterOverride.x) - VIEW.x, y: toLocal(this.groupCenterOverride.y) - VIEW.y };
    }
    const fixed = this.pet.groupingFixedCenterEnabled === true ? this.pet.groupingFixedCenter : null;
    if (fixed && Number.isFinite(fixed.x) && Number.isFinite(fixed.y))
      return { x: fixed.x * VIEW.w, y: fixed.y * VIEW.h };
    const runtime = this.pet.groupingRuntime?.desktop;
    if (runtime?.center && runtime.topology === S.groupingTopologySignature(AREAS)) {
      return { x: runtime.center.x * VIEW.w, y: runtime.center.y * VIEW.h };
    }
    if (runtime?.anchorCenter && runtime.anchorTopology === S.groupingTopologySignature(AREAS)) {
      return { x: runtime.anchorCenter.x * VIEW.w, y: runtime.anchorCenter.y * VIEW.h };
    }
    return null;
  },

  /** 返回虚拟中心所在屏幕；无效中心由宿主重新生成。 */
  groupingTargetArea() {
    const center = this.groupingCenterPoint();
    return center ? S.resolveRect(AREAS, center.x, center.y) : null;
  },

  /** 宠物不在聚集目标屏幕时保留迁移标记，包括当前受宠物级限制的情况。 */
  isGroupingMarked() {
    if (this.pet.groupingEnabled !== true || this.confineToScreen !== true || !this.pos) return false;
    const target = this.groupingTargetArea();
    if (!target) return false;
    const current = S.resolveRect(AREAS, this.pos.x + this.halfW, this.pos.y + this.halfH);
    return current !== target;
  },

  /** 聚集标记高于回归和避让；单宠限制解除后标记自动转为可执行迁移。 */
  isGroupingMigrationPending() {
    return this.isGroupingMarked() && S.isGroupingMovementAllowed(this.pet, 'desktop') && !this.isWorkingBusy();
  },

  /** 为一次自主移动计算聚集参与资格、屏幕边界与可行方向。 */
  groupingMovePolicy({ cx, cy, groupingMarked, yielding, preferredName, verticalOnly }) {
    const combined = this.confineToScreen === true && this.pet.groupingEnabled === true;
    const targetArea = combined ? this.groupingTargetArea() : null;
    const currentArea = S.resolveRect(AREAS, cx, cy);
    const migrationPending =
      groupingMarked && S.isGroupingMovementAllowed(this.pet, 'desktop') && !this.isWorkingBusy();
    const wanderArea = this.confineToScreen
      ? combined && targetArea
        ? migrationPending
          ? null
          : groupingMarked
            ? currentArea
            : targetArea
        : currentArea
      : null;
    const groupEligible =
      this.pet.groupingEnabled === true &&
      S.isGroupingMovementAllowed(this.pet, 'desktop') &&
      !preferredName &&
      !verticalOnly &&
      !yielding &&
      (migrationPending ||
        (this.moveTargets || []).filter(
          (target) => target.groupEligible !== false && !target.suspended && !target.sleeping,
        ).length > 0);
    const distanceToArea = (point, area) => {
      return Math.sqrt(S.distToRectSq(area, point.x, point.y));
    };
    const migrationDistance = migrationPending ? distanceToArea({ x: cx, y: cy }, targetArea) : 0;
    const headings = groupEligible
      ? S.groupingHeadings(this.facing, this.facingY).map((heading) => ({
          dir: heading.facing === 'right' ? 1 : -1,
          verticalSign: heading.facingY === 'down' ? 1 : -1,
        }))
      : null;
    return { targetArea, migrationDistance, wanderArea, groupEligible, headings, migrationPending };
  },

  /** 迁移中的候选落点必须比当前位置更靠近目标屏幕。 */
  isGroupingMigrationCandidate(point, policy) {
    if (!policy.migrationPending) return true;
    return Math.sqrt(S.distToRectSq(policy.targetArea, point.x, point.y)) < policy.migrationDistance;
  },

  /** 把协调器的桌面坐标快照转成共享聚集算法使用的局部坐标。 */
  groupingPeers() {
    return (this.moveTargets || []).map((target) => ({
      x: toLocal(target.x) - VIEW.x,
      y: toLocal(target.y) - VIEW.y,
      size: toLocal(target.size),
      eligible: target.groupEligible,
      suspended: target.suspended,
      sleeping: target.sleeping,
      working: target.working,
      artRect: target.artRect
        ? {
            x: toLocal(target.artRect.x) - VIEW.x,
            y: toLocal(target.artRect.y) - VIEW.y,
            width: toLocal(target.artRect.width),
            height: toLocal(target.artRect.height),
          }
        : undefined,
    }));
  },

  /** 解析本轮可用聚集中心，并回报临时生成的新中心。 */
  resolveGroupingCenter(allPeers, wanderArea) {
    const overrideX =
      this.groupCenterOverride && Number.isFinite(this.groupCenterOverride.x)
        ? toLocal(this.groupCenterOverride.x) - VIEW.x
        : NaN;
    const overrideY =
      this.groupCenterOverride && Number.isFinite(this.groupCenterOverride.y)
        ? toLocal(this.groupCenterOverride.y) - VIEW.y
        : NaN;
    const fixedPoint = this.pet.groupingFixedCenterEnabled === true ? this.pet.groupingFixedCenter : undefined;
    const fixedX = fixedPoint && Number.isFinite(fixedPoint.x) ? fixedPoint.x * VIEW.w : NaN;
    const fixedY = fixedPoint && Number.isFinite(fixedPoint.y) ? fixedPoint.y * VIEW.h : NaN;
    const groupingRuntime = this.pet.groupingRuntime?.desktop;
    const topology = S.groupingTopologySignature(AREAS);
    const storedCenterCandidate =
      groupingRuntime?.center && groupingRuntime.topology === topology
        ? { x: groupingRuntime.center.x * VIEW.w, y: groupingRuntime.center.y * VIEW.h }
        : null;
    const bounds = (wanderArea ? [wanderArea] : AREAS).map((area) => ({
      x: area.x,
      y: area.y,
      width: area.width,
      height: area.height,
    }));
    const storedCenter =
      storedCenterCandidate &&
      bounds.some((area) => S.groupCenterWithinArea(storedCenterCandidate, area)) &&
      S.groupCenterWithinArea(storedCenterCandidate, wanderArea)
        ? storedCenterCandidate
        : null;
    const center = S.resolveGroupCenter({
      override: this.groupCenterOverride
        ? { x: overrideX, y: overrideY, expiresAt: this.groupCenterOverride.expiresAt }
        : null,
      fixedCenter: Number.isFinite(fixedX) && Number.isFinite(fixedY) ? { x: fixedX, y: fixedY } : null,
      storedCenter,
      peers: allPeers,
      bounds,
      wanderArea,
      now: groupingRuntime && !storedCenter ? groupingRuntime.generationAt : Date.now(),
      intervalSec: this.pet.groupingCenterIntervalSec,
      size: this.size,
    });
    if (
      center &&
      groupingRuntime &&
      !storedCenter &&
      !fixedPoint &&
      !(this.groupCenterOverride && this.groupCenterOverride.expiresAt > Date.now())
    ) {
      S.postAction(BASE + '/grouping-center/report', {
        surface: 'desktop',
        center: { x: center.x / VIEW.w, y: center.y / VIEW.h },
        topology,
        generation: groupingRuntime.generation,
      }).then((ok) => {
        if (!ok) console.warn('[dsh-pet] 聚集中心回报未送达 pet=' + this.pet.id);
      });
    }
    return center;
  },

  /** 从可行路线中选择均衡落点。 */
  selectGroupingRoute(groupCandidates, wanderArea) {
    const allPeers = this.groupingPeers();
    const center = this.resolveGroupingCenter(allPeers, wanderArea);
    if (!center) return null;
    const peers = allPeers.filter((_entry, index) => this.moveTargets[index]?.petId !== this.pet.id);
    const safeGroupCandidates = groupCandidates.filter(
      ({ point }) => !this.endpointOverlapsProtected(point.x / VIEW.w, point.y / VIEW.h),
    );
    const candidatesForGroup = safeGroupCandidates.length > 0 ? safeGroupCandidates : groupCandidates;
    return S.chooseBalancedGroupCandidate(candidatesForGroup, peers, center) || null;
  },
});
