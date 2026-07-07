import {
  DEFAULT_LEVEL_BUDGETS,
  type AgentType,
  type ResearchLane,
  type ResearchLevel,
  type ResearchMode,
} from '@kanteishi/shared';

/**
 * AG-02 Research Planner v0 — テンプレート駆動の決定的DAG生成。
 * §9.2: 画像領域と調査領域は依存がない限り同時に開始する。
 * v0はレベル別の固定テンプレート。カテゴリ固有の質問・調査項目は
 * config/categories/*.yaml を将来ここで解釈する(W5)。
 */

export interface PlannedTask {
  taskKey: string;
  agentType: AgentType;
  lane: ResearchLane;
  label: string;
  dependsOn: string[];
  units: number;
  /** 必須タスクの失敗は調査全体をfailedにする(§9.2)。falseならpartial */
  required: boolean;
}

export function planTasks(targetLevel: Exclude<ResearchLevel, 0>): PlannedTask[] {
  const tasks: PlannedTask[] = [
    { taskKey: 'visual', agentType: 'AG03_visual_analyst', lane: 'image', label: '画像の特徴分析', dependsOn: [], units: 4, required: false },
    { taskKey: 'mark_ocr', agentType: 'AG04_mark_ocr_analyst', lane: 'image', label: '刻印・ラベル文字の解析', dependsOn: [], units: 3, required: false },
    { taskKey: 'catalog', agentType: 'AG05_catalog_specialist', lane: 'item_edition', label: '商品・版の候補照合', dependsOn: [], units: 5, required: true },
  ];

  if (targetLevel >= 2) {
    tasks.push({
      taskKey: 'condition_rarity', agentType: 'AG06_condition_rarity', lane: 'condition',
      label: '状態・希少条件チェック', dependsOn: ['visual', 'catalog'], units: 6, required: false,
    });
  }
  if (targetLevel >= 3) {
    tasks.push({
      taskKey: 'market_domestic', agentType: 'AG07_market_researcher', lane: 'market',
      label: '国内の比較事例調査', dependsOn: ['catalog'], units: 10, required: false,
    });
    tasks.push({
      taskKey: 'market_overseas', agentType: 'AG07_market_researcher', lane: 'market',
      label: '海外の比較事例調査', dependsOn: ['catalog'], units: 10, required: false,
    });
  }

  const analysisKeys = tasks.map((t) => t.taskKey);
  tasks.push({
    taskKey: 'normalize', agentType: 'AG10_evidence_normalizer', lane: 'evidence',
    label: '根拠の重複除去・出典品質評価', dependsOn: analysisKeys, units: 1, required: true,
  });
  if (targetLevel >= 2) {
    tasks.push({
      taskKey: 'contradiction', agentType: 'AG11_contradiction_detector', lane: 'evidence',
      label: '反証・矛盾チェック', dependsOn: ['normalize'], units: 1, required: false,
    });
  }
  const calibrateDeps = targetLevel >= 2 ? ['normalize', 'contradiction'] : ['normalize'];
  tasks.push({
    taskKey: 'calibrate', agentType: 'AG12_confidence_calibrator', lane: 'evidence',
    label: '項目別信頼度の算定', dependsOn: calibrateDeps, units: 1, required: true,
  });
  tasks.push({
    taskKey: 'questions', agentType: 'AG13_question_planner', lane: 'evidence',
    label: '追加確認事項の整理', dependsOn: ['calibrate'], units: 1, required: false,
  });
  tasks.push({
    taskKey: 'report', agentType: 'AG14_report_composer', lane: 'evidence',
    label: 'レポート作成', dependsOn: ['calibrate', 'questions'], units: 1, required: true,
  });

  return tasks;
}

export function budgetFor(targetLevel: Exclude<ResearchLevel, 0>) {
  return DEFAULT_LEVEL_BUDGETS[targetLevel];
}

export function plannedWorkSummary(tasks: PlannedTask[]) {
  return tasks.map((t) => ({ lane: t.lane, task: t.label, units: t.units }));
}

export type { ResearchMode };
