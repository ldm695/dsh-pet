/**
 * 多宠工作状态 1v1 粘性分配器（纯逻辑，供桌面 Helper 主进程与测试共用）。
 *
 * 规则：
 * - 活跃 `agentKey` 持续绑定已分配的 `petId`，直到该 agent 离开快照或对应宠物不再符合条件；
 * - 新出现的 `agentKey` 按 `startedAt`（平手按 `key` 字典序）依次从空闲宠物中随机挑一只；
 * - 每次建立新绑定递增 `assignmentRevision`，即使新旧状态相同也能触发目标宠物刷新动画与气泡。
 * @module dsh-pet/src/shared/work-status-assignment
 */
import type { WorkStatusAgentSnapshot } from './work-status.ts';

export interface WorkStatusPetAssignment {
  agentKey: string;
  petId: string;
  agent: WorkStatusAgentSnapshot;
  /** 每次建立新归属关系时递增，确保更换归属但档位相同也能重新触发展示。 */
  assignmentRevision: number;
}

export interface ReleasedWorkStatusAssignment {
  agentKey: string;
  petId: string;
  assignmentRevision: number;
}

export interface WorkStatusAssignmentResult {
  assignments: WorkStatusPetAssignment[];
  released: ReleasedWorkStatusAssignment[];
}

interface AssignmentOwner {
  petId: string;
  assignmentRevision: number;
}

/**
 * 进程级共享的 1v1 粘性分配器。
 * 调用方只传入当前可见、清醒且启用工作状态联动的 `eligiblePetIds`。
 */
export class WorkStatusAssignmentManager {
  // 类字段一律 declare + 构造器赋值，避免 es2020 降级引入未声明的 @oxc-project/runtime helper。
  declare private readonly owners: Map<string, AssignmentOwner>;
  declare private assignmentRevision: number;
  declare private readonly random: () => number;

  constructor(random: () => number = Math.random) {
    this.owners = new Map();
    this.assignmentRevision = 0;
    this.random = random;
  }

  reconcile(agents: readonly WorkStatusAgentSnapshot[], eligiblePetIds: readonly string[]): WorkStatusAssignmentResult {
    const currentByKey = new Map<string, WorkStatusAgentSnapshot>();
    for (const agent of agents) {
      if (!agent || typeof agent.key !== 'string' || agent.key.length === 0) continue;
      currentByKey.set(agent.key, agent);
    }

    const eligible = [...new Set(eligiblePetIds.filter((petId) => typeof petId === 'string' && petId.length > 0))];
    const eligibleSet = new Set(eligible);
    const released: ReleasedWorkStatusAssignment[] = [];

    for (const [agentKey, owner] of this.owners) {
      if (currentByKey.has(agentKey) && eligibleSet.has(owner.petId)) continue;
      released.push({ agentKey, ...owner });
      this.owners.delete(agentKey);
    }

    const orderedAgents = [...currentByKey.values()].sort((a, b) => {
      const byStart = a.startedAt - b.startedAt;
      if (byStart !== 0) return byStart;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
    const occupied = new Set([...this.owners.values()].map((owner) => owner.petId));

    for (const agent of orderedAgents) {
      if (this.owners.has(agent.key)) continue;
      const available = eligible.filter((petId) => !occupied.has(petId));
      if (available.length === 0) break;

      const roll = this.random();
      const normalizedRoll = Number.isFinite(roll) ? Math.max(0, Math.min(roll, 1)) : 0;
      const index = Math.min(available.length - 1, Math.floor(normalizedRoll * available.length));
      const owner = {
        petId: available[index],
        assignmentRevision: ++this.assignmentRevision,
      };
      this.owners.set(agent.key, owner);
      occupied.add(owner.petId);
    }

    const assignments: WorkStatusPetAssignment[] = [];
    for (const agent of orderedAgents) {
      const owner = this.owners.get(agent.key);
      if (!owner) continue;
      assignments.push({
        agentKey: agent.key,
        petId: owner.petId,
        agent,
        assignmentRevision: owner.assignmentRevision,
      });
    }

    return { assignments, released };
  }
}
