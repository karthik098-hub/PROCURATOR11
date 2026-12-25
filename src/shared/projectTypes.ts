import type { ProjectStatus } from './types';

export type ProjectDomainId = 'hardware' | 'software' | 'simulation';

export type ProjectSectionId =
  | 'overview'
  | 'journal'
  | 'milestones'
  | 'hardware'
  | 'software'
  | 'aiml'
  | 'simulation'
  | 'resources'
  | 'files'
  | 'report';

export interface ProjectDomainMeta {
  id: ProjectDomainId;
  label: string;
  shortLabel: string;
  description: string;
}

export const PROJECT_DOMAINS: ProjectDomainMeta[] = [
  {
    id: 'hardware',
    label: 'Hardware',
    shortLabel: 'HW',
    description: 'Schematics, PCB revisions, BOM, embedded firmware, digital/VLSI, physical build & test bench',
  },
  {
    id: 'software',
    label: 'Software',
    shortLabel: 'SW',
    description: 'Architecture, stack, APIs, repos, releases, dev tools, AI/ML modeling & software tests',
  },
  {
    id: 'simulation',
    label: 'Simulation',
    shortLabel: 'SIM',
    description: 'Theory, mathematical models, solver setup, parameter sweeps, runs & simulated-vs-physical checks',
  },
];

export const SUGGESTED_DOMAIN_SUBCATEGORIES: Record<ProjectDomainId, string[]> = {
  hardware: [
    'Analog Electronics',
    'Digital Electronics',
    'Embedded Systems',
    'IoT',
    'PCB Design',
    'VLSI/FPGA',
    'RF and Antennas',
    'Sensors and Instrumentation',
    'Power Electronics',
    'Robotics',
    'Communication Hardware',
    'Digital Systems',
    'VLSI',
    'FPGA',
    'Instrumentation',
  ],
  software: [
    'Desktop Application',
    'Mobile Application',
    'Web Application',
    'Backend/API',
    'Database',
    'Automation',
    'AI Assistant',
    'AI Model',
    'ML Model',
    'Deep Learning',
    'Computer Vision',
    'Speech Processing',
    'Data Science',
    'Operating Systems',
    'Cybersecurity',
    'CLI Tool',
    'AI / Machine Learning',
    'Compiler / Systems',
    'Developer Tool',
  ],
  simulation: [
    'Analog Circuit Simulation',
    'Digital Logic Simulation',
    'DSP',
    'Communication Systems',
    'Control Systems',
    'Electromagnetics',
    'RF and Transmission Lines',
    'Semiconductor Simulation',
    'MATLAB/Simulink Modelling',
    'Robotics Simulation',
    'MATLAB / Simulink',
    'SPICE / Circuit Simulation',
    'Signal Processing',
    'Electromagnetics / RF',
    'Thermal / Mechanical',
    'Numerical Modeling',
    'AI / Synthetic Simulation',
  ],
};

export const COMMON_DEV_TOOL_SUGGESTIONS: string[] = [
  'VS Code',
  'Codex',
  'Antigravity',
  'Claude Code',
  'Cursor',
  'Git',
  'MATLAB',
  'Simulink',
  'LTspice',
  'KiCad',
  'PyTorch',
  'TensorFlow',
  'Docker',
  'Vivado',
];

export const COMMON_AI_METHOD_SUGGESTIONS: string[] = [
  'AI-Assisted Coding',
  'Wake-Word / Audio ML',
  'Deep Learning',
  'Classical ML',
  'Reinforcement Learning',
  'NLP / LLM',
  'Computer Vision',
  'Signal Processing ML',
];

export const PROJECT_SECTION_META: Record<
  ProjectSectionId,
  { id: ProjectSectionId; label: string; group: 'common' | 'domain'; domain?: ProjectDomainId; description: string }
> = {
  overview: {
    id: 'overview',
    label: 'Overview',
    group: 'common',
    description: 'Living problem statement, motivation, scope, constraints, objectives, state & next action',
  },
  journal: {
    id: 'journal',
    label: 'Diary & Log',
    group: 'common',
    description: 'Chronological engineering journal, observations, debugging sessions, prompt notes & activity history',
  },
  milestones: {
    id: 'milestones',
    label: 'Milestones & Time',
    group: 'common',
    description: 'Ordered deliverables, acceptance checks, timer sessions & manual time adjustments',
  },
  hardware: {
    id: 'hardware',
    label: 'Hardware Engineering',
    group: 'domain',
    domain: 'hardware',
    description: 'Design revisions, pin mappings, BOM, implementation build, hardware tests & embedded/VLSI specs',
  },
  software: {
    id: 'software',
    label: 'Software Engineering',
    group: 'domain',
    domain: 'software',
    description: 'Requirements, architecture, stack, repo refs, releases, AI-assisted coding log & software tests',
  },
  aiml: {
    id: 'aiml',
    label: 'AI / ML Model',
    group: 'domain',
    domain: 'software',
    description: 'Dataset splits, base model, training config, experiments, evaluation metrics & checkpoints',
  },
  simulation: {
    id: 'simulation',
    label: 'Simulation & Analysis',
    group: 'domain',
    domain: 'simulation',
    description: 'Assumptions, mathematical models, solver parameters, runs & theoretical-simulated-measured checks',
  },
  resources: {
    id: 'resources',
    label: 'Resources & Costs',
    group: 'common',
    description: 'Unified tools, inventory allocations, budget estimate & linked Money Manager expenses',
  },
  files: {
    id: 'files',
    label: 'Files & Links',
    group: 'common',
    description: 'Managed engineering folders, drawings, screenshots, receipts & external references',
  },
  report: {
    id: 'report',
    label: 'Living Report & Archive',
    group: 'common',
    description: 'Live assembled report, narrative edits, snapshots, PDF/Markdown/DOCX & portable ZIP archive',
  },
};

export const LEGACY_SECTION_TO_ADAPTIVE: Record<string, ProjectSectionId> = {
  plan: 'overview',
  overview: 'overview',
  log: 'journal',
  logs: 'journal',
  journal: 'journal',
  milestones: 'milestones',
  ideas: 'overview',
  tools: 'resources',
  components: 'resources',
  expenses: 'resources',
  resources: 'resources',
  files: 'files',
  links: 'files',
  hardware: 'hardware',
  software: 'software',
  aiml: 'aiml',
  simulation: 'simulation',
  report: 'report',
  notes: 'journal',
};

export function normalizeProjectSectionId(section: string | null | undefined): ProjectSectionId {
  if (!section) return 'overview';
  const mapped = LEGACY_SECTION_TO_ADAPTIVE[section.trim().toLowerCase()];
  return mapped || 'overview';
}

export function normalizeDomainIds(input: unknown): ProjectDomainId[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set<ProjectDomainId>();
  for (const item of input) {
    const val = String(item || '').trim().toLowerCase();
    if (val === 'hardware' || val === 'software' || val === 'simulation') {
      valid.add(val);
    }
  }
  const order: ProjectDomainId[] = ['hardware', 'software', 'simulation'];
  return order.filter((d) => valid.has(d));
}

export function combineDomainLabel(domains: ProjectDomainId[], fallbackCategory?: string): string {
  const clean = normalizeDomainIds(domains);
  if (clean.length === 0) {
    return fallbackCategory && fallbackCategory.trim() ? fallbackCategory.trim() : 'General / Research';
  }
  const labels = clean.map((d) => (d === 'hardware' ? 'Hardware' : d === 'software' ? 'Software' : 'Simulation'));
  return labels.join(' + ');
}

export interface ProjectMilestone {
  id: string;
  title: string;
  description?: string;
  dueDate: string | null;
  completedDate?: string | null;
  completed: boolean;
  status?: 'pending' | 'in_progress' | 'completed' | 'blocked' | 'deferred';
  weight?: number;
  prerequisites?: string;
  deliverables?: string;
  evidenceSummary?: string;
  linkedJournalIds?: string[];
  reminderEnabled?: boolean;
  reminderTime?: string | null;
  advanceMinutes?: number;
  preciseTiming?: boolean;
  sortOrder: number;
}

export interface ProjectSubObjective {
  id: string;
  title: string;
  completed: boolean;
}

export interface ProjectSuccessCriterion {
  id: string;
  text: string;
  met: boolean;
}

export interface ProjectIdeaProblem {
  id: string;
  kind: 'Idea' | 'Problem';
  description: string;
  severity: string;
  status: string;
  solution: string;
  date: string;
}

export interface ProjectOverviewData {
  problemStatement: string;
  motivation: string;
  expectedOutcome: string;
  scope: string;
  constraints: string;
  currentState: string;
  nextAction: string;
  acceptanceConditions: string;
  subObjectives: ProjectSubObjective[];
  successCriteria: ProjectSuccessCriterion[];
  ideasProblems?: ProjectIdeaProblem[];
}

export interface ProjectHardwareSpec {
  architecture: string;
  schematicsNotes: string;
  pinMappings: string;
  pcbRevisionNotes: string;
  calculations: string;
  implementationNotes: string;
  wiringNotes: string;
  safetyChecks: string;
  enableEmbeddedPanel?: boolean;
  enableDigitalVlsiPanel?: boolean;
  embedded: {
    microcontroller: string;
    firmwareVersion: string;
    toolchain: string;
    pinAssignments: string;
    protocols: string;
    interfaces: string;
    memoryNotes: string;
  };
  digitalVlsi: {
    targetDevice: string;
    hdlLanguage: string;
    clockDomainNotes: string;
    truthTables: string;
    timingDiagrams: string;
    synthesisReport: string;
    resourceUtilization: string;
  };
}

export interface ProjectAiAssistRecord {
  id: string;
  timestamp: string;
  toolName: string;
  purpose: string;
  promptSummary: string;
  generatedSummary: string;
  validationStatus: 'pending' | 'verified' | 'bugs_found' | 'rejected';
  decision: 'accepted' | 'modified' | 'rejected' | 'pending';
  issuesFound: string;
}

export interface ProjectSoftwareSpec {
  requirements: string;
  features: string;
  architecture: string;
  modulesBreakdown: string;
  techStack: string;
  languages: string[];
  frameworks: string[];
  libraries: string[];
  repoUrl: string;
  branch: string;
  commitRef: string;
  dbSchemaNotes: string;
  apiNotes: string;
  devEnvironment: string;
  deploymentNotes: string;
  buildArtifactsNotes: string;
  enableAiMlPanel?: boolean;
  aiAssistLogs: ProjectAiAssistRecord[];
}

export interface ProjectAiMetricTarget {
  id: string;
  metricName: string;
  split: 'train' | 'validation' | 'test' | 'benchmark';
  targetValue: string;
  measuredValue: string;
  unit: string;
  notes: string;
}

export interface ProjectAiMlSpec {
  problemFormulation: string;
  intendedUse: string;
  architecture: string;
  parameterCount: string;
  baseModel: string;
  datasetSources: string;
  datasetLicenses: string;
  trainSplit: string;
  valSplit: string;
  testSplit: string;
  preprocessing: string;
  trainingConfig: string;
  computeHardware: string;
  checkpointsNotes: string;
  wakeWordMode?: boolean;
  wakeWordConfig?: {
    triggerPhrase: string;
    sampleRateHz: string;
    windowMs: string;
    threshold: string;
    targetFar: string;
    targetFrr: string;
  };
  targetMetrics: ProjectAiMetricTarget[];
}

export interface ProjectSimulationParam {
  id: string;
  name: string;
  value: string;
  unit: string;
  notes: string;
}

export interface ProjectSimulationSpec {
  objective: string;
  theory: string;
  assumptions: string;
  mathModels: string;
  simulatorName: string;
  simulatorVersion: string;
  solverSettings: string;
  inputSignals: string;
  parameters: ProjectSimulationParam[];
  interpretation: string;
  limitations: string;
}

export interface ProjectDomainSpecs {
  hardware: ProjectHardwareSpec;
  software: ProjectSoftwareSpec;
  aiml: ProjectAiMlSpec;
  simulation: ProjectSimulationSpec;
}

export interface ProjectSectionConfig {
  order: ProjectSectionId[];
  hidden: ProjectSectionId[];
  collapsed: boolean;
  showFormerDomains: boolean;
}

export type ProjectJournalEntryType =
  | 'Work Session'
  | 'Research'
  | 'Design Decision'
  | 'Experiment'
  | 'Problem'
  | 'Debugging'
  | 'Failure'
  | 'Solution'
  | 'Meeting'
  | 'Idea'
  | 'Result';

export const PROJECT_JOURNAL_ENTRY_TYPES: ProjectJournalEntryType[] = [
  'Work Session',
  'Research',
  'Design Decision',
  'Experiment',
  'Problem',
  'Debugging',
  'Failure',
  'Solution',
  'Meeting',
  'Idea',
  'Result',
];

export const PROJECT_JOURNAL_PROMPT_LABELS: Array<{ key: keyof ProjectJournalPrompts; question: string }> = [
  { key: 'planned', question: 'What did I plan?' },
  { key: 'executed', question: 'What did I actually do?' },
  { key: 'rationale', question: 'Why did I choose this approach?' },
  { key: 'toolsUsed', question: 'What tools or components did I use?' },
  { key: 'failed', question: 'What failed or broke?' },
  { key: 'learned', question: 'What did I observe or learn?' },
  { key: 'nextStep', question: 'What is the next step?' },
];

export interface ProjectJournalPrompts {
  planned?: string;
  executed?: string;
  rationale?: string;
  toolsUsed?: string;
  failed?: string;
  learned?: string;
  nextStep?: string;
}

export interface ProjectJournalEntry {
  id: string;
  projectId: string;
  entryDate: string;
  entryTime: string;
  title: string;
  contentMarkdown: string;
  entryType: ProjectJournalEntryType;
  durationMinutes: number | null;
  tags: string[];
  prompts: ProjectJournalPrompts;
  linkedMilestoneIds: string[];
  linkedEntityRefs: Array<{ entityType: string; entityId: string; label: string }>;
  attachmentFileIds: string[];
  revisionCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ProjectResourceLink {
  id: string;
  projectId: string;
  domain: 'hardware' | 'software' | 'simulation' | 'general';
  resourceType: 'component' | 'tool' | 'software_tool' | 'dataset' | 'model' | 'reference' | 'service';
  name: string;
  inventoryItemId: string | null;
  resourceId: string | null;
  requiredQty: number;
  unit: string;
  allocationStatus: 'planned' | 'allocated' | 'consumed' | 'borrowed' | 'purchased' | 'reusable';
  stockCommitted: boolean;
  estimatedUnitCostPaise: number;
  notes: string;
  url: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectExperiment {
  id: string;
  projectId: string;
  domain: 'hardware' | 'software' | 'aiml' | 'simulation';
  title: string;
  hypothesis: string;
  revisionLabel: string;
  seedValue: string;
  configJson: Record<string, unknown>;
  metricsJson: Record<string, unknown>;
  status: 'planned' | 'running' | 'completed' | 'failed' | 'inconclusive';
  outcomeSummary: string;
  linkedFileIds: string[];
  linkedJournalId: string | null;
  runAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectTestResult {
  id: string;
  projectId: string;
  domain: 'hardware' | 'software' | 'aiml' | 'simulation';
  testType: 'hardware_bench' | 'unit' | 'integration' | 'manual' | 'aiml_eval' | 'theory_sim_hw_compare';
  name: string;
  conditionLabel: string;
  expectedValue: string;
  theoreticalValue: string;
  simulatedValue: string;
  measuredValue: string;
  unit: string;
  instrument: string;
  uncertainty: string;
  status: 'pending' | 'passed' | 'failed' | 'partial' | 'blocked';
  prototypeRevision: string;
  notes: string;
  testedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectVersion {
  id: string;
  projectId: string;
  versionTag: string;
  domain: 'hardware' | 'software' | 'aiml' | 'simulation' | 'general';
  title: string;
  summary: string;
  commitRef: string;
  artifactFileIds: string[];
  releasedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectReportSectionRecord {
  id: string;
  projectId: string;
  sectionKey: string;
  title: string;
  narrativeMarkdown: string;
  included: boolean;
  sortOrder: number;
  updatedAt: string;
}

export interface ProjectReportSnapshot {
  id: string;
  projectId: string;
  title: string;
  mode: 'concise' | 'detailed' | 'archival';
  includedSections: string[];
  markdownContent: string;
  createdAt: string;
}

export interface ProjectActivityEvent {
  id: string;
  projectId: string;
  eventType: string;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ProjectFinanceSummary {
  estimatedBudgetPaise: number;
  plannedBomPaise: number;
  actualSpentPaise: number;
  reimbursablePaise: number;
  variancePaise: number;
  linkedTransactions: Array<{
    id: string;
    date: string;
    title: string;
    description: string;
    category: string;
    amountPaise: number;
    txType: string;
    reimbursable: boolean;
    accountName?: string | null;
  }>;
}

export interface ProjectTimeSummary {
  totalTrackedMinutes: number;
  sessionCount: number;
  byDomainMinutes: Record<string, number>;
  recentSessions: Array<{
    id: string;
    title: string;
    category: string;
    startTime: string;
    endTime: string | null;
    durationMinutes: number;
    summary: string;
    isManual?: boolean;
  }>;
}

export interface ProjectTemplateSpec {
  id: string;
  name: string;
  description: string;
  domains: ProjectDomainId[];
  suggestedSubcategories: string[];
  defaultObjectivePrompt: string;
  folderPresets: string[];
  enableEmbedded?: boolean;
  enableDigitalVlsi?: boolean;
  enableAiMl?: boolean;
}

export const PROJECT_TEMPLATES: ProjectTemplateSpec[] = [
  {
    id: 'blank',
    name: 'Blank Project',
    description: 'Clean general or research workspace without pre-loaded domain panels.',
    domains: [],
    suggestedSubcategories: [],
    defaultObjectivePrompt: '',
    folderPresets: ['Requirements', 'References', 'Reports'],
  },
  {
    id: 'hardware-embedded',
    name: 'Hardware + Embedded System',
    description: 'PCB, schematics, BOM, firmware, pin mappings, bench measurements & photos.',
    domains: ['hardware'],
    suggestedSubcategories: ['Embedded Systems', 'PCB Design'],
    defaultObjectivePrompt: '',
    folderPresets: ['Requirements', 'References', 'Design', 'Code', 'Test Results', 'Photos', 'Receipts', 'Reports'],
    enableEmbedded: true,
  },
  {
    id: 'software-app',
    name: 'Software Application',
    description: 'Architecture, stack, APIs, version history, tests & AI-assisted coding log.',
    domains: ['software'],
    suggestedSubcategories: ['Desktop Application', 'Backend / API'],
    defaultObjectivePrompt: '',
    folderPresets: ['Requirements', 'References', 'Design', 'Code', 'Test Results', 'Releases', 'Reports'],
  },
  {
    id: 'ai-ml-model',
    name: 'AI / Machine Learning Model',
    description: 'Dataset splits, base model, hyperparameter runs, evaluation metrics & checkpoints.',
    domains: ['software'],
    suggestedSubcategories: ['AI / Machine Learning'],
    defaultObjectivePrompt: '',
    folderPresets: ['Requirements', 'References', 'Code', 'Datasets', 'Experiments', 'Test Results', 'Releases', 'Reports'],
    enableAiMl: true,
  },
  {
    id: 'simulation-study',
    name: 'Simulation & Modeling',
    description: 'Mathematical models, assumptions, solver runs, sweep files & result comparisons.',
    domains: ['simulation'],
    suggestedSubcategories: ['MATLAB / Simulink', 'Numerical Modeling'],
    defaultObjectivePrompt: '',
    folderPresets: ['Requirements', 'References', 'Simulation', 'Experiments', 'Test Results', 'Reports'],
  },
  {
    id: 'hw-sw-sim',
    name: 'Hardware + Software + Simulation',
    description: 'Full cross-domain engineering system linking plant simulation, embedded code & physical build.',
    domains: ['hardware', 'software', 'simulation'],
    suggestedSubcategories: ['Embedded Systems', 'AI / Machine Learning', 'Control Systems'],
    defaultObjectivePrompt: '',
    folderPresets: [
      'Requirements',
      'References',
      'Design',
      'Code',
      'Datasets',
      'Simulation',
      'Experiments',
      'Test Results',
      'Photos',
      'Receipts',
      'Releases',
      'Reports',
    ],
    enableEmbedded: true,
    enableAiMl: true,
  },
];

export const ENGINEERING_FOLDER_PRESETS: string[] = [
  'Requirements',
  'References',
  'Design',
  'Code',
  'Datasets',
  'Simulation',
  'Experiments',
  'Test Results',
  'Photos',
  'Receipts',
  'Releases',
  'Reports',
];

export function defaultProjectOverview(): ProjectOverviewData {
  return {
    problemStatement: '',
    motivation: '',
    expectedOutcome: '',
    scope: '',
    constraints: '',
    currentState: '',
    nextAction: '',
    acceptanceConditions: '',
    subObjectives: [],
    successCriteria: [],
    ideasProblems: [],
  };
}

export function defaultProjectDomainSpecs(): ProjectDomainSpecs {
  return {
    hardware: {
      architecture: '',
      schematicsNotes: '',
      pinMappings: '',
      pcbRevisionNotes: '',
      calculations: '',
      implementationNotes: '',
      wiringNotes: '',
      safetyChecks: '',
      enableEmbeddedPanel: false,
      enableDigitalVlsiPanel: false,
      embedded: {
        microcontroller: '',
        firmwareVersion: '',
        toolchain: '',
        pinAssignments: '',
        protocols: '',
        interfaces: '',
        memoryNotes: '',
      },
      digitalVlsi: {
        targetDevice: '',
        hdlLanguage: '',
        clockDomainNotes: '',
        truthTables: '',
        timingDiagrams: '',
        synthesisReport: '',
        resourceUtilization: '',
      },
    },
    software: {
      requirements: '',
      features: '',
      architecture: '',
      modulesBreakdown: '',
      techStack: '',
      languages: [],
      frameworks: [],
      libraries: [],
      repoUrl: '',
      branch: '',
      commitRef: '',
      dbSchemaNotes: '',
      apiNotes: '',
      devEnvironment: '',
      deploymentNotes: '',
      buildArtifactsNotes: '',
      enableAiMlPanel: false,
      aiAssistLogs: [],
    },
    aiml: {
      problemFormulation: '',
      intendedUse: '',
      architecture: '',
      parameterCount: '',
      baseModel: '',
      datasetSources: '',
      datasetLicenses: '',
      trainSplit: '',
      valSplit: '',
      testSplit: '',
      preprocessing: '',
      trainingConfig: '',
      computeHardware: '',
      checkpointsNotes: '',
      wakeWordMode: false,
      wakeWordConfig: {
        triggerPhrase: '',
        sampleRateHz: '16000',
        windowMs: '1000',
        threshold: '0.5',
        targetFar: '',
        targetFrr: '',
      },
      targetMetrics: [],
    },
    simulation: {
      objective: '',
      theory: '',
      assumptions: '',
      mathModels: '',
      simulatorName: '',
      simulatorVersion: '',
      solverSettings: '',
      inputSignals: '',
      parameters: [],
      interpretation: '',
      limitations: '',
    },
  };
}

export function mergeOverviewData(raw: unknown, legacyIdeasProblems?: ProjectIdeaProblem[]): ProjectOverviewData {
  const base = defaultProjectOverview();
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    problemStatement: typeof obj.problemStatement === 'string' ? obj.problemStatement : base.problemStatement,
    motivation: typeof obj.motivation === 'string' ? obj.motivation : base.motivation,
    expectedOutcome: typeof obj.expectedOutcome === 'string' ? obj.expectedOutcome : base.expectedOutcome,
    scope: typeof obj.scope === 'string' ? obj.scope : base.scope,
    constraints: typeof obj.constraints === 'string' ? obj.constraints : base.constraints,
    currentState: typeof obj.currentState === 'string' ? obj.currentState : base.currentState,
    nextAction: typeof obj.nextAction === 'string' ? obj.nextAction : base.nextAction,
    acceptanceConditions:
      typeof obj.acceptanceConditions === 'string' ? obj.acceptanceConditions : base.acceptanceConditions,
    subObjectives: Array.isArray(obj.subObjectives) ? (obj.subObjectives as ProjectSubObjective[]) : [],
    successCriteria: Array.isArray(obj.successCriteria) ? (obj.successCriteria as ProjectSuccessCriterion[]) : [],
    ideasProblems: Array.isArray(obj.ideasProblems)
      ? (obj.ideasProblems as ProjectIdeaProblem[])
      : legacyIdeasProblems || [],
  };
}

export function mergeDomainSpecs(raw: unknown): ProjectDomainSpecs {
  const base = defaultProjectDomainSpecs();
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const hw = obj.hardware && typeof obj.hardware === 'object' ? (obj.hardware as Record<string, unknown>) : {};
  const sw = obj.software && typeof obj.software === 'object' ? (obj.software as Record<string, unknown>) : {};
  const ai = obj.aiml && typeof obj.aiml === 'object' ? (obj.aiml as Record<string, unknown>) : {};
  const sim = obj.simulation && typeof obj.simulation === 'object' ? (obj.simulation as Record<string, unknown>) : {};
  const emb = hw.embedded && typeof hw.embedded === 'object' ? (hw.embedded as Record<string, unknown>) : {};
  const vlsi = hw.digitalVlsi && typeof hw.digitalVlsi === 'object' ? (hw.digitalVlsi as Record<string, unknown>) : {};
  const ww = ai.wakeWordConfig && typeof ai.wakeWordConfig === 'object' ? (ai.wakeWordConfig as Record<string, unknown>) : {};

  return {
    hardware: {
      ...base.hardware,
      ...hw,
      embedded: { ...base.hardware.embedded, ...emb },
      digitalVlsi: { ...base.hardware.digitalVlsi, ...vlsi },
    },
    software: {
      ...base.software,
      ...sw,
      languages: Array.isArray(sw.languages) ? (sw.languages as string[]) : base.software.languages,
      frameworks: Array.isArray(sw.frameworks) ? (sw.frameworks as string[]) : base.software.frameworks,
      libraries: Array.isArray(sw.libraries) ? (sw.libraries as string[]) : base.software.libraries,
      aiAssistLogs: Array.isArray(sw.aiAssistLogs) ? (sw.aiAssistLogs as ProjectAiAssistRecord[]) : [],
    },
    aiml: {
      ...base.aiml,
      ...ai,
      wakeWordConfig: { ...base.aiml.wakeWordConfig!, ...ww },
      targetMetrics: Array.isArray(ai.targetMetrics) ? (ai.targetMetrics as ProjectAiMetricTarget[]) : [],
    },
    simulation: {
      ...base.simulation,
      ...sim,
      parameters: Array.isArray(sim.parameters) ? (sim.parameters as ProjectSimulationParam[]) : [],
    },
  };
}

export function shouldEnableEmbeddedPanel(
  subcategories: string[],
  tags: string[],
  specs?: ProjectDomainSpecs
): boolean {
  if (specs?.hardware?.enableEmbeddedPanel) return true;
  const hay = [...subcategories, ...tags].join(' ').toLowerCase();
  return /\b(embedded|iot|microcontroller|mcu|esp32|stm32|arduino|robotics|firmware|rtos)\b/.test(hay);
}

export function shouldEnableDigitalVlsiPanel(
  subcategories: string[],
  tags: string[],
  specs?: ProjectDomainSpecs
): boolean {
  if (specs?.hardware?.enableDigitalVlsiPanel) return true;
  const hay = [...subcategories, ...tags].join(' ').toLowerCase();
  return /\b(vlsi|fpga|digital|verilog|vhdl|hdl|rtl|asic|systemverilog)\b/.test(hay);
}

export function shouldEnableAiMlSection(
  domains: ProjectDomainId[],
  subcategories: string[],
  tags: string[],
  aiMethods: string[],
  specs?: ProjectDomainSpecs,
  experimentCount = 0
): boolean {
  if (specs?.software?.enableAiMlPanel) return true;
  if (aiMethods.length > 0 || experimentCount > 0) return true;
  if (!domains.includes('software') && !domains.includes('simulation')) return false;
  const hay = [...subcategories, ...tags].join(' ').toLowerCase();
  return /\b(ai|ml|machine learning|deep learning|neural|wake[- ]?word|data science|nlp|llm|vision|pytorch|tensorflow)\b/.test(
    hay
  );
}

export interface AdaptiveSectionItem {
  id: ProjectSectionId;
  label: string;
  group: 'common' | 'domain';
  activeForCurrentDomain: boolean;
  formerDomainWithData: boolean;
  hiddenByUser: boolean;
}

export function getAdaptiveProjectSections(opts: {
  domains: ProjectDomainId[];
  subcategories?: string[];
  tags?: string[];
  aiMethods?: string[];
  specs?: ProjectDomainSpecs;
  sectionConfig?: Partial<ProjectSectionConfig> | null;
  domainDataPresence?: Partial<Record<'hardware' | 'software' | 'aiml' | 'simulation', boolean>>;
  aimlExperimentCount?: number;
}): AdaptiveSectionItem[] {
  const domains = normalizeDomainIds(opts.domains);
  const subcats = opts.subcategories || [];
  const tags = opts.tags || [];
  const aiMethods = opts.aiMethods || [];
  const showFormer = Boolean(opts.sectionConfig?.showFormerDomains);
  const hiddenSet = new Set<ProjectSectionId>(opts.sectionConfig?.hidden || []);
  const presence = opts.domainDataPresence || {};

  const aiMlActive = shouldEnableAiMlSection(
    domains,
    subcats,
    tags,
    aiMethods,
    opts.specs,
    opts.aimlExperimentCount || 0
  );

  const defaultOrder: ProjectSectionId[] = [
    'overview',
    'journal',
    'milestones',
    'hardware',
    'software',
    'aiml',
    'simulation',
    'resources',
    'files',
    'report',
  ];

  const userOrder = Array.isArray(opts.sectionConfig?.order) ? opts.sectionConfig!.order : [];
  const mergedOrder: ProjectSectionId[] = [];
  for (const id of [...userOrder, ...defaultOrder]) {
    if (PROJECT_SECTION_META[id] && !mergedOrder.includes(id)) {
      mergedOrder.push(id);
    }
  }

  const results: AdaptiveSectionItem[] = [];
  for (const id of mergedOrder) {
    const meta = PROJECT_SECTION_META[id];
    let activeForCurrentDomain = true;
    let formerDomainWithData = false;

    if (id === 'hardware') {
      activeForCurrentDomain = domains.includes('hardware');
      formerDomainWithData = !activeForCurrentDomain && Boolean(presence.hardware);
    } else if (id === 'software') {
      activeForCurrentDomain = domains.includes('software');
      formerDomainWithData = !activeForCurrentDomain && Boolean(presence.software);
    } else if (id === 'aiml') {
      activeForCurrentDomain = aiMlActive && (domains.includes('software') || domains.includes('simulation'));
      formerDomainWithData = !activeForCurrentDomain && Boolean(presence.aiml);
    } else if (id === 'simulation') {
      activeForCurrentDomain = domains.includes('simulation');
      formerDomainWithData = !activeForCurrentDomain && Boolean(presence.simulation);
    }

    if (!activeForCurrentDomain && !(showFormer && formerDomainWithData)) {
      continue;
    }

    results.push({
      id,
      label: meta.label,
      group: meta.group,
      activeForCurrentDomain,
      formerDomainWithData,
      hiddenByUser: hiddenSet.has(id),
    });
  }

  return results;
}

export function computeProjectProgress(opts: {
  progressMode?: 'manual' | 'milestone_derived' | string;
  manualProgress?: number;
  milestones?: Array<{ completed?: boolean; weight?: number }>;
}): { percent: number; completedCount: number; totalCount: number } {
  const milestones = Array.isArray(opts.milestones) ? opts.milestones : [];
  const totalCount = milestones.length;
  const completedCount = milestones.filter((m) => Boolean(m.completed)).length;

  if (opts.progressMode === 'milestone_derived') {
    if (totalCount === 0) return { percent: 0, completedCount: 0, totalCount: 0 };
    const totalWeight = milestones.reduce((acc, m) => acc + (typeof m.weight === 'number' && m.weight > 0 ? m.weight : 1), 0);
    const doneWeight = milestones.reduce(
      (acc, m) => acc + (m.completed ? (typeof m.weight === 'number' && m.weight > 0 ? m.weight : 1) : 0),
      0
    );
    const percent = totalWeight > 0 ? Math.round((doneWeight / totalWeight) * 100) : 0;
    return { percent: Math.max(0, Math.min(100, percent)), completedCount, totalCount };
  }

  const manual = typeof opts.manualProgress === 'number' && Number.isFinite(opts.manualProgress) ? opts.manualProgress : 0;
  return {
    percent: Math.max(0, Math.min(100, Math.round(manual))),
    completedCount,
    totalCount,
  };
}

export interface SecretDetectionResult {
  hasSensitiveContent: boolean;
  matches: string[];
}

export function detectSensitiveCredentials(text: string): SecretDetectionResult {
  if (!text || typeof text !== 'string') return { hasSensitiveContent: false, matches: [] };
  const matches: string[] = [];
  const rules: Array<{ label: string; regex: RegExp }> = [
    { label: 'Private Key Block', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i },
    { label: 'OpenAI / sk- API Key', regex: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/ },
    { label: 'GitHub Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
    { label: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
    { label: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
    { label: 'Slack Token', regex: /\bxox[baprs]-[0-9A-Za-z-]{12,}\b/ },
    { label: 'Bearer Token', regex: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}\b/i },
    {
      label: 'Hardcoded Secret/Password Assignment',
      regex: /(?:api[_-]?key|secret[_-]?key|access[_-]?token|password|passwd|client[_-]?secret)\s*[:=]\s*['"]?[A-Za-z0-9._~+/=!@#$%^&*-]{8,}/i,
    },
  ];
  for (const r of rules) {
    if (r.regex.test(text)) {
      matches.push(r.label);
    }
  }
  return { hasSensitiveContent: matches.length > 0, matches };
}

export interface LivingReportAssemblyInput {
  mode: 'concise' | 'detailed' | 'archival';
  includedSections: string[];
  project: {
    id: string;
    title: string;
    status: ProjectStatus;
    category: string;
    domains: ProjectDomainId[];
    subcategories: string[];
    tags: string[];
    toolsUsed: string[];
    aiMethods: string[];
    priority: string;
    startDate: string | null;
    targetDate: string | null;
    objective: string;
    requirements: string;
    currentStage: string;
    progressPercent: number;
    milestones: ProjectMilestone[];
    importantLinks: Array<{ title: string; url: string; linkType: string; description?: string; accessedAt?: string }>;
  };
  overview: ProjectOverviewData;
  specs: ProjectDomainSpecs;
  journal: ProjectJournalEntry[];
  resources: ProjectResourceLink[];
  experiments: ProjectExperiment[];
  tests: ProjectTestResult[];
  versions: ProjectVersion[];
  finance: ProjectFinanceSummary;
  time: ProjectTimeSummary;
  reportSections: ProjectReportSectionRecord[];
  files: Array<{ id: string; displayName: string; relativePath?: string; mimeType: string; sizeBytes: number }>;
}

function formatPaiseSafe(paise: number): string {
  const abs = Math.abs(Math.round(paise));
  const sign = paise < 0 ? '-' : '';
  return `${sign}INR ${(abs / 100).toFixed(2)}`;
}

function notRecordedIfEmpty(val: string | null | undefined): string {
  return val && val.trim() ? val.trim() : '_Not recorded_';
}

export function buildDeterministicMarkdownReport(input: LivingReportAssemblyInput): string {
  const { project, overview, specs, mode, includedSections } = input;
  const includeSet = new Set(includedSections.length > 0 ? includedSections : [
    'overview',
    'objectives',
    'milestones',
    'hardware',
    'software',
    'aiml',
    'simulation',
    'experiments',
    'tests',
    'journal',
    'resources',
    'finance',
    'files',
    'narrative',
  ]);
  const narrativeByKey = new Map<string, ProjectReportSectionRecord>(
    input.reportSections.map((s) => [s.sectionKey, s])
  );

  const lines: string[] = [];
  const domainLabel = combineDomainLabel(project.domains, project.category);

  lines.push(`# ${project.title}`);
  lines.push('');
  lines.push(`- **Status:** ${project.status} | **Priority:** ${project.priority} | **Progress:** ${project.progressPercent}%`);
  lines.push(`- **Domains / Classification:** ${domainLabel}${project.subcategories.length ? ` (${project.subcategories.join(', ')})` : ''}`);
  lines.push(`- **Report Mode:** ${mode === 'concise' ? 'Concise Summary' : mode === 'archival' ? 'Full Archival Report' : 'Detailed Engineering Report'}`);
  lines.push(`- **Timeline:** Start: ${project.startDate || 'Not recorded'} · Target: ${project.targetDate || 'Not recorded'}`);
  if (project.toolsUsed.length > 0) lines.push(`- **Tools:** ${project.toolsUsed.join(', ')}`);
  if (project.aiMethods.length > 0) lines.push(`- **AI / ML Methods:** ${project.aiMethods.join(', ')}`);
  if (project.tags.length > 0) lines.push(`- **Tags:** ${project.tags.join(', ')}`);
  lines.push('');
  lines.push('> Factual Status Note: Planned items, hypotheses, and AI-assisted suggestions are labeled distinctly from verified measurements, test outcomes, and completed deliverables. Unpopulated sections are marked _Not recorded_.');
  lines.push('');

  const tocEntries: string[] = [];
  const bodyChunks: string[] = [];
  let figureIndex = 1;

  const addSection = (key: string, heading: string, contentLines: string[]) => {
    if (!includeSet.has(key)) return;
    const slug = heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    tocEntries.push(`- [${heading}](#${slug})`);
    bodyChunks.push(`## ${heading}`, '');
    const narrative = narrativeByKey.get(key);
    if (narrative && narrative.included && narrative.narrativeMarkdown.trim()) {
      bodyChunks.push(narrative.narrativeMarkdown.trim(), '');
    }
    bodyChunks.push(...contentLines, '');
  };

  addSection('overview', '1. Project Overview & Living State', [
    `**Objective:** ${notRecordedIfEmpty(project.objective)}`,
    '',
    `**Problem Statement:** ${notRecordedIfEmpty(overview.problemStatement)}`,
    '',
    `**Motivation:** ${notRecordedIfEmpty(overview.motivation)}`,
    '',
    `**Expected Outcome:** ${notRecordedIfEmpty(overview.expectedOutcome)}`,
    '',
    `**Scope:** ${notRecordedIfEmpty(overview.scope)}`,
    '',
    `**Constraints:** ${notRecordedIfEmpty(overview.constraints)}`,
    '',
    `**Current Working State:** ${notRecordedIfEmpty(overview.currentState)}`,
    '',
    `**Next Action (Planned):** ${notRecordedIfEmpty(overview.nextAction)}`,
  ]);

  const objLines: string[] = [];
  if (overview.subObjectives.length === 0) {
    objLines.push('**Sub-objectives:** _Not recorded_');
  } else {
    objLines.push('**Sub-objectives:**');
    for (const s of overview.subObjectives) {
      objLines.push(`- [${s.completed ? 'x' : ' '}] ${s.title} _(${s.completed ? 'Completed' : 'Planned'})_`);
    }
  }
  objLines.push('');
  if (overview.successCriteria.length === 0) {
    objLines.push('**Success Criteria:** _Not recorded_');
  } else {
    objLines.push('**Success Criteria:**');
    for (const c of overview.successCriteria) {
      objLines.push(`- [${c.met ? 'x' : ' '}] ${c.text} _(${c.met ? 'Verified Met' : 'Target Pending'})_`);
    }
  }
  if (overview.acceptanceConditions.trim()) {
    objLines.push('', `**Acceptance Conditions:** ${overview.acceptanceConditions.trim()}`);
  }
  addSection('objectives', '2. Objectives & Acceptance Criteria', objLines);

  const msLines: string[] = [];
  if (project.milestones.length === 0) {
    msLines.push('_No milestones recorded._');
  } else {
    msLines.push('| Milestone | Status | Target Date | Completed Date | Evidence |');
    msLines.push('| --- | --- | --- | --- | --- |');
    for (const m of project.milestones) {
      msLines.push(
        `| ${m.title.replace(/\|/g, '/')} | ${m.completed ? 'Completed' : m.status || 'Planned'} | ${m.dueDate || 'Not set'} | ${m.completedDate || '—'} | ${(m.evidenceSummary || 'Not recorded').replace(/\|/g, '/')} |`
      );
    }
  }
  msLines.push(
    '',
    `**Tracked Time:** ${Math.floor(input.time.totalTrackedMinutes / 60)}h ${input.time.totalTrackedMinutes % 60}m across ${input.time.sessionCount} session(s).`
  );
  addSection('milestones', '3. Milestones & Time Allocation', msLines);

  if (project.domains.includes('hardware') || specs.hardware.architecture.trim() || specs.hardware.pinMappings.trim()) {
    const hwLines = [
      `**Hardware Architecture:** ${notRecordedIfEmpty(specs.hardware.architecture)}`,
      '',
      `**Schematics & Design Calculations:** ${notRecordedIfEmpty(specs.hardware.schematicsNotes || specs.hardware.calculations)}`,
      '',
      `**Pin Mappings:** ${notRecordedIfEmpty(specs.hardware.pinMappings)}`,
      '',
      `**PCB Revisions:** ${notRecordedIfEmpty(specs.hardware.pcbRevisionNotes)}`,
      '',
      `**Implementation & Wiring Notes:** ${notRecordedIfEmpty(specs.hardware.implementationNotes || specs.hardware.wiringNotes)}`,
      '',
      `**Safety Checks:** ${notRecordedIfEmpty(specs.hardware.safetyChecks)}`,
    ];
    if (specs.hardware.embedded.microcontroller.trim() || specs.hardware.embedded.firmwareVersion.trim()) {
      hwLines.push(
        '',
        '### Embedded Firmware Sub-section',
        `- **Microcontroller:** ${notRecordedIfEmpty(specs.hardware.embedded.microcontroller)}`,
        `- **Firmware Version:** ${notRecordedIfEmpty(specs.hardware.embedded.firmwareVersion)}`,
        `- **Protocols / Interfaces:** ${notRecordedIfEmpty([specs.hardware.embedded.protocols, specs.hardware.embedded.interfaces].filter(Boolean).join('; '))}`,
        `- **Pin Assignments:** ${notRecordedIfEmpty(specs.hardware.embedded.pinAssignments)}`
      );
    }
    if (specs.hardware.digitalVlsi.targetDevice.trim() || specs.hardware.digitalVlsi.synthesisReport.trim()) {
      hwLines.push(
        '',
        '### Digital / VLSI Sub-section',
        `- **Target Device & HDL:** ${notRecordedIfEmpty([specs.hardware.digitalVlsi.targetDevice, specs.hardware.digitalVlsi.hdlLanguage].filter(Boolean).join(' / '))}`,
        `- **Synthesis & Utilization:** ${notRecordedIfEmpty(specs.hardware.digitalVlsi.synthesisReport || specs.hardware.digitalVlsi.resourceUtilization)}`
      );
    }
    addSection('hardware', '4. Hardware Engineering', hwLines);
  }

  if (project.domains.includes('software') || specs.software.architecture.trim() || specs.software.techStack.trim()) {
    const swLines = [
      `**Requirements:** ${notRecordedIfEmpty(specs.software.requirements || project.requirements)}`,
      '',
      `**Features & Modules:** ${notRecordedIfEmpty(specs.software.features || specs.software.modulesBreakdown)}`,
      '',
      `**Software Architecture:** ${notRecordedIfEmpty(specs.software.architecture)}`,
      '',
      `**Tech Stack:** ${notRecordedIfEmpty(specs.software.techStack || [...specs.software.languages, ...specs.software.frameworks].join(', '))}`,
      '',
      `**Repository / Branch / Commit:** ${notRecordedIfEmpty([specs.software.repoUrl, specs.software.branch, specs.software.commitRef].filter(Boolean).join(' · '))}`,
      '',
      `**Database Schema & APIs:** ${notRecordedIfEmpty([specs.software.dbSchemaNotes, specs.software.apiNotes].filter(Boolean).join('\n\n'))}`,
      '',
      `**Deployment & Build Artifacts:** ${notRecordedIfEmpty(specs.software.deploymentNotes || specs.software.buildArtifactsNotes)}`,
    ];
    if (input.versions.length > 0) {
      swLines.push('', '### Release & Version History', '');
      for (const v of input.versions) {
        swLines.push(`- **${v.versionTag}** (${v.releasedAt.slice(0, 10)}) — ${v.title}: ${v.summary || 'No notes'}`);
      }
    }
    if (specs.software.aiAssistLogs.length > 0 && mode !== 'concise') {
      swLines.push('', '### AI-Assisted Development Verification Log _(AI suggestions separated from verified changes)_', '');
      for (const log of specs.software.aiAssistLogs) {
        swLines.push(
          `- **${log.toolName}** (${log.timestamp.slice(0, 10)}, decision: \`${log.decision}\`, validation: \`${log.validationStatus}\`) — ${log.purpose}: ${log.generatedSummary || log.promptSummary}`
        );
      }
    }
    addSection('software', '5. Software Engineering', swLines);
  }

  if (specs.aiml.problemFormulation.trim() || specs.aiml.architecture.trim() || specs.aiml.targetMetrics.length > 0) {
    const aiLines = [
      `**Problem Formulation:** ${notRecordedIfEmpty(specs.aiml.problemFormulation)}`,
      '',
      `**Intended Use:** ${notRecordedIfEmpty(specs.aiml.intendedUse)}`,
      '',
      `**Model Architecture & Base Model:** ${notRecordedIfEmpty([specs.aiml.architecture, specs.aiml.baseModel, specs.aiml.parameterCount].filter(Boolean).join(' · '))}`,
      '',
      `**Datasets & Licenses:** ${notRecordedIfEmpty([specs.aiml.datasetSources, specs.aiml.datasetLicenses].filter(Boolean).join(' | '))}`,
      '',
      `**Train / Val / Test Splits:** Train: ${specs.aiml.trainSplit || 'Not recorded'} · Val: ${specs.aiml.valSplit || 'Not recorded'} · Test: ${specs.aiml.testSplit || 'Not recorded'}`,
      '',
      `**Training Config & Hardware:** ${notRecordedIfEmpty([specs.aiml.trainingConfig, specs.aiml.computeHardware].filter(Boolean).join(' · '))}`,
    ];
    if (specs.aiml.wakeWordMode && specs.aiml.wakeWordConfig) {
      const wc = specs.aiml.wakeWordConfig;
      aiLines.push(
        '',
        '### Wake-Word / Keyword Spotting Configuration',
        `- **Trigger Phrase:** ${notRecordedIfEmpty(wc.triggerPhrase)}`,
        `- **Sample Rate / Window / Threshold:** ${wc.sampleRateHz || '—'} Hz · ${wc.windowMs || '—'} ms · threshold ${wc.threshold || '—'}`,
        `- **Target FAR / FRR:** FAR ${wc.targetFar || 'Not recorded'} · FRR ${wc.targetFrr || 'Not recorded'}`
      );
    }
    if (specs.aiml.targetMetrics.length > 0) {
      aiLines.push('', '| Metric | Split | Target (Planned) | Measured (Verified) | Unit | Notes |', '| --- | --- | --- | --- | --- | --- |');
      for (const m of specs.aiml.targetMetrics) {
        aiLines.push(
          `| ${m.metricName} | ${m.split} | ${m.targetValue || '—'} | ${m.measuredValue || 'Not measured'} | ${m.unit || '—'} | ${m.notes || ''} |`
        );
      }
    }
    addSection('aiml', '6. AI / ML Model Specification & Evaluation', aiLines);
  }

  if (project.domains.includes('simulation') || specs.simulation.mathModels.trim() || specs.simulation.theory.trim()) {
    const simLines = [
      `**Simulation Objective:** ${notRecordedIfEmpty(specs.simulation.objective)}`,
      '',
      `**Theory & Assumptions:** ${notRecordedIfEmpty([specs.simulation.theory, specs.simulation.assumptions].filter(Boolean).join('\n\n'))}`,
      '',
      `**Mathematical Models:** ${notRecordedIfEmpty(specs.simulation.mathModels)}`,
      '',
      `**Simulator & Solver:** ${notRecordedIfEmpty([specs.simulation.simulatorName, specs.simulation.simulatorVersion, specs.simulation.solverSettings].filter(Boolean).join(' · '))}`,
      '',
      `**Interpretation & Limitations:** ${notRecordedIfEmpty([specs.simulation.interpretation, specs.simulation.limitations].filter(Boolean).join('\n\n'))}`,
    ];
    if (specs.simulation.parameters.length > 0 && mode !== 'concise') {
      simLines.push('', '| Parameter | Value | Unit | Notes |', '| --- | --- | --- | --- |');
      for (const p of specs.simulation.parameters) {
        simLines.push(`| ${p.name} | ${p.value} | ${p.unit || '—'} | ${p.notes || ''} |`);
      }
    }
    addSection('simulation', '7. Simulation & Modeling', simLines);
  }

  const expLines: string[] = [];
  if (input.experiments.length === 0) {
    expLines.push('_No recorded experiments or runs._');
  } else {
    for (const exp of input.experiments) {
      expLines.push(
        `- **${exp.title}** [${exp.domain.toUpperCase()} · ${exp.status}] (${exp.runAt.slice(0, 10)}) — Hypothesis: ${exp.hypothesis || 'Not recorded'} · Observed Outcome: ${exp.outcomeSummary || 'Not recorded'}`
      );
    }
  }
  addSection('experiments', '8. Experiments & Prototype Runs', expLines);

  const testLines: string[] = [];
  if (input.tests.length === 0) {
    testLines.push('_No recorded test results._');
  } else {
    testLines.push('| Test | Domain | Theoretical | Simulated | Expected | Measured | Status | Revision |');
    testLines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const t of input.tests) {
      testLines.push(
        `| ${t.name.replace(/\|/g, '/')} | ${t.domain} | ${t.theoreticalValue || '—'} | ${t.simulatedValue || '—'} | ${t.expectedValue || '—'} | ${t.measuredValue || 'Not measured'}${t.unit ? ` ${t.unit}` : ''} | ${t.status} | ${t.prototypeRevision || '—'} |`
      );
    }
  }
  addSection('tests', '9. Verification, Bench Tests & Comparisons', testLines);

  const journalLimit = mode === 'concise' ? 10 : input.journal.length;
  const journalSlice = input.journal.slice(0, journalLimit);
  const jLines: string[] = [];
  if (journalSlice.length === 0) {
    jLines.push('_No project journal entries recorded._');
  } else {
    for (const entry of journalSlice) {
      jLines.push(`### ${entry.entryDate} ${entry.entryTime} · ${entry.entryType} — ${entry.title}`);
      if (entry.durationMinutes) jLines.push(`_Duration: ${entry.durationMinutes}m_`);
      if (entry.contentMarkdown.trim()) jLines.push('', entry.contentMarkdown.trim());
      if (mode === 'archival') {
        const pLines = PROJECT_JOURNAL_PROMPT_LABELS
          .map((q) => ({ q: q.question, v: entry.prompts[q.key] }))
          .filter((item) => item.v && item.v.trim())
          .map((item) => `- **${item.q}** ${item.v!.trim()}`);
        if (pLines.length > 0) jLines.push('', ...pLines);
      }
      jLines.push('');
    }
  }
  addSection('journal', '10. Engineering Diary & Work Log', jLines);

  const resLines: string[] = [];
  if (input.resources.length === 0) {
    resLines.push('_No tools or BOM resources recorded._');
  } else {
    resLines.push('| Resource / Component | Domain | Type | Qty | Allocation Status | Est. Unit Cost |');
    resLines.push('| --- | --- | --- | --- | --- | --- |');
    for (const r of input.resources) {
      resLines.push(
        `| ${r.name.replace(/\|/g, '/')} | ${r.domain} | ${r.resourceType} | ${r.requiredQty} ${r.unit || ''} | ${r.allocationStatus} | ${formatPaiseSafe(r.estimatedUnitCostPaise)} |`
      );
    }
  }
  addSection('resources', '11. Tools, BOM & Resources', resLines);

  const finLines = [
    `- **Estimated Budget:** ${formatPaiseSafe(input.finance.estimatedBudgetPaise)}`,
    `- **Planned BOM / Resource Estimate:** ${formatPaiseSafe(input.finance.plannedBomPaise)}`,
    `- **Actual Linked Spending (Money Manager):** ${formatPaiseSafe(input.finance.actualSpentPaise)}`,
    `- **Reimbursable Portion:** ${formatPaiseSafe(input.finance.reimbursablePaise)}`,
  ];
  if (input.finance.linkedTransactions.length > 0 && mode !== 'concise') {
    finLines.push('', '| Date | Item / Description | Category | Amount | Reimbursable |', '| --- | --- | --- | --- | --- |');
    for (const tx of input.finance.linkedTransactions) {
      finLines.push(
        `| ${tx.date} | ${(tx.title || tx.description).replace(/\|/g, '/')} | ${tx.category} | ${formatPaiseSafe(tx.amountPaise)} | ${tx.reimbursable ? 'Yes' : 'No'} |`
      );
    }
  }
  addSection('finance', '12. Budget & Expense Summary', finLines);

  const fileLines: string[] = [];
  const imageFiles = input.files.filter((f) => f.mimeType.startsWith('image/'));
  const docFiles = input.files.filter((f) => !f.mimeType.startsWith('image/'));
  if (imageFiles.length > 0) {
    fileLines.push('### Figures & Photos', '');
    for (const img of imageFiles) {
      fileLines.push(`- **Figure ${figureIndex++}:** ${img.displayName}${img.relativePath ? ` _(${img.relativePath})_` : ''}`);
    }
    fileLines.push('');
  }
  if (docFiles.length > 0) {
    fileLines.push('### Attached Engineering Files', '');
    for (const f of docFiles) {
      fileLines.push(`- ${f.displayName} (${Math.max(1, Math.round(f.sizeBytes / 1024))} KB)${f.relativePath ? ` — ${f.relativePath}` : ''}`);
    }
    fileLines.push('');
  }
  if (project.importantLinks.length > 0) {
    fileLines.push('### References & Links', '');
    for (const l of project.importantLinks) {
      fileLines.push(`- [${l.title}](${l.url}) — ${l.linkType}${l.description ? `: ${l.description}` : ''}${l.accessedAt ? ` _(accessed ${l.accessedAt})_` : ''}`);
    }
  }
  if (fileLines.length === 0) {
    fileLines.push('_No files or external references recorded._');
  }
  addSection('files', '13. Attachments, Figures & References', fileLines);

  const extraNarrative = narrativeByKey.get('conclusion');
  if (includeSet.has('narrative') && extraNarrative && extraNarrative.included && extraNarrative.narrativeMarkdown.trim()) {
    addSection('narrative', '14. Closing Narrative & Lessons Learned', [extraNarrative.narrativeMarkdown.trim()]);
  }

  if (tocEntries.length > 0) {
    lines.push('## Table of Contents', '', ...tocEntries, '');
  }
  lines.push(...bodyChunks);

  return lines.join('\n');
}
