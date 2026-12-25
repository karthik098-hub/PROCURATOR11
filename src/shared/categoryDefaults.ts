import type { CategoryScope } from './types';

export interface DefaultCategorySpec {
  seedKey: string;
  scope: CategoryScope;
  name: string;
  parentSeedKey?: string | null;
  internalKey: string | null;
  isSystemLocked: boolean;
  systemReason: string | null;
  sortOrder: number;
  color?: string;
}

export const CATEGORY_SCOPE_META: Record<
  CategoryScope,
  { label: string; moduleLabel: string; isFinancialHistoryProtected: boolean; supportsReorder: boolean }
> = {
  expense: {
    label: 'Expense Categories',
    moduleLabel: 'Money Manager',
    isFinancialHistoryProtected: true,
    supportsReorder: true,
  },
  income: {
    label: 'Income Categories',
    moduleLabel: 'Money Manager',
    isFinancialHistoryProtected: true,
    supportsReorder: true,
  },
  payment_method: {
    label: 'Payment Methods',
    moduleLabel: 'Money Manager',
    isFinancialHistoryProtected: true,
    supportsReorder: true,
  },
  project: {
    label: 'Project Categories',
    moduleLabel: 'Projects',
    isFinancialHistoryProtected: false,
    supportsReorder: true,
  },
  'other-skills': {
    label: 'Skills & Books Categories',
    moduleLabel: 'Other Skills & Books',
    isFinancialHistoryProtected: false,
    supportsReorder: true,
  },
  resources: {
    label: 'Resource Collections',
    moduleLabel: 'Resources',
    isFinancialHistoryProtected: false,
    supportsReorder: true,
  },
  inventory: {
    label: 'Tools & Components Categories',
    moduleLabel: 'Tools & Components',
    isFinancialHistoryProtected: false,
    supportsReorder: true,
  },
  habit: {
    label: 'Habit Categories',
    moduleLabel: 'Habit Tracker',
    isFinancialHistoryProtected: false,
    supportsReorder: true,
  },
  learning: {
    label: 'Activity & Learning Categories',
    moduleLabel: 'Planner & Activities',
    isFinancialHistoryProtected: false,
    supportsReorder: true,
  },
  task: {
    label: 'Task Categories',
    moduleLabel: 'Task Manager',
    isFinancialHistoryProtected: false,
    supportsReorder: true,
  },
  event: {
    label: 'Event Categories',
    moduleLabel: 'Event Calendar',
    isFinancialHistoryProtected: false,
    supportsReorder: true,
  },
};

export const UNCATEGORIZED_SYSTEM_REASON =
  'System fallback category used to keep historical or orphaned records intact when a populated category is deleted. You can rename its display label or hide it from optional pickers, but its fallback identity cannot be permanently deleted.';

function buildScopeDefaults(
  scope: CategoryScope,
  items: Array<{ name: string; internalKey?: string | null; color?: string }>
): DefaultCategorySpec[] {
  const specs: DefaultCategorySpec[] = items.map((item, idx) => ({
    seedKey: `${scope}:${(item.internalKey || item.name).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
    scope,
    name: item.name,
    internalKey: item.internalKey ?? null,
    isSystemLocked: false,
    systemReason: null,
    sortOrder: idx * 10,
    color: item.color,
  }));

  // Essential system fallback per scope (always last by default)
  specs.push({
    seedKey: `${scope}:uncategorized`,
    scope,
    name: 'Uncategorized',
    internalKey: 'uncategorized',
    isSystemLocked: true,
    systemReason: UNCATEGORIZED_SYSTEM_REASON,
    sortOrder: 9999,
  });

  return specs;
}

export const DEFAULT_CATEGORY_SPECS: DefaultCategorySpec[] = [
  ...buildScopeDefaults('expense', [
    { name: 'Food', internalKey: 'food' },
    { name: 'Books', internalKey: 'books' },
    { name: 'Components & Tools', internalKey: 'components_tools' },
    { name: 'Subscription', internalKey: 'subscription' },
    { name: 'Travel', internalKey: 'travel' },
    { name: 'Utilities', internalKey: 'utilities' },
    { name: 'Entertainment', internalKey: 'entertainment' },
    { name: 'General', internalKey: 'general' },
    { name: 'Education', internalKey: 'education' },
    { name: 'Accommodation', internalKey: 'accommodation' },
    { name: 'Health & Fitness', internalKey: 'health_fitness' },
    { name: 'Personal', internalKey: 'personal' },
    { name: 'Family & Gifts', internalKey: 'family_gifts' },
    { name: 'Financial Charges', internalKey: 'financial_charges' },
  ]),
  // Starter two-level Expense Subcategories (seeded strictly once, freely editable/archivable/mergeable)
  ...[
    { parent: 'expense:food', names: ['Groceries', 'Meals & Dining', 'Snacks & Beverages', 'Hostel / Mess'] },
    { parent: 'expense:books', names: ['Textbooks', 'Reference Notes & Printing', 'Stationery'] },
    { parent: 'expense:education', names: ['Tuition & Fees', 'Exam Fees', 'Online Courses', 'Workshops'] },
    { parent: 'expense:components_tools', names: ['Microcontrollers & Boards', 'Sensors & Modules', 'Passive Components', 'PCB & Fabrication', 'Lab Tools'] },
    { parent: 'expense:subscription', names: ['Cloud & Hosting', 'Software Tools', 'Streaming & Media', 'AI / Dev Services'] },
    { parent: 'expense:travel', names: ['Local Commute', 'Bus / Train', 'Fuel & Parking', 'Cab / Auto', 'Intercity Travel'] },
    { parent: 'expense:utilities', names: ['Electricity', 'Internet & Wi-Fi', 'Mobile Recharge', 'Water & Gas'] },
    { parent: 'expense:accommodation', names: ['Rent / Hostel', 'Room Maintenance', 'Laundry'] },
    { parent: 'expense:health_fitness', names: ['Medicines', 'Doctor / Checkup', 'Gym & Sports'] },
    { parent: 'expense:personal', names: ['Clothing', 'Grooming', 'Accessories'] },
    { parent: 'expense:entertainment', names: ['Movies & Events', 'Outings', 'Games & Hobbies'] },
    { parent: 'expense:family_gifts', names: ['Gifts', 'Family Support', 'Donations'] },
    { parent: 'expense:financial_charges', names: ['Bank Fees', 'Late Charges', 'Tax & Misc Fees'] },
  ].flatMap((group) =>
    group.names.map((subName, idx): DefaultCategorySpec => ({
      seedKey: `${group.parent}::${subName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      scope: 'expense',
      name: subName,
      parentSeedKey: group.parent,
      internalKey: null,
      isSystemLocked: false,
      systemReason: null,
      sortOrder: (idx + 1) * 10,
    }))
  ),
  ...buildScopeDefaults('income', [
    { name: 'Salary', internalKey: 'salary' },
    { name: 'Stipend', internalKey: 'stipend' },
    { name: 'Freelance', internalKey: 'freelance' },
    { name: 'Scholarship', internalKey: 'scholarship' },
    { name: 'Gift', internalKey: 'gift' },
    { name: 'Refund', internalKey: 'refund' },
    { name: 'Other Income', internalKey: 'other_income' },
  ]),
  ...buildScopeDefaults('payment_method', [
    { name: 'UPI', internalKey: 'upi' },
    { name: 'Cash', internalKey: 'cash' },
    { name: 'Bank Transfer', internalKey: 'bank_transfer' },
    { name: 'Debit Card', internalKey: 'debit_card' },
    { name: 'Credit Card', internalKey: 'credit_card' },
    { name: 'Wallet', internalKey: 'wallet' },
  ]),
  ...buildScopeDefaults('project', [
    { name: 'Engineering', internalKey: 'engineering' },
    { name: 'Software', internalKey: 'software' },
    { name: 'Hardware', internalKey: 'hardware' },
    { name: 'Simulation', internalKey: 'simulation' },
    { name: 'Research', internalKey: 'research' },
    { name: 'Personal', internalKey: 'personal' },
    { name: 'General', internalKey: 'general' },
  ]),
  ...[
    {
      parent: 'project:hardware',
      names: [
        'Embedded Systems',
        'IoT',
        'PCB Design',
        'Power Electronics',
        'Robotics',
        'Digital Systems',
        'VLSI',
        'FPGA',
        'Instrumentation',
      ],
    },
    {
      parent: 'project:software',
      names: [
        'Web Application',
        'Desktop Application',
        'Mobile Application',
        'Backend / API',
        'CLI Tool',
        'AI / Machine Learning',
        'Data Science',
        'Automation',
        'Compiler / Systems',
        'Developer Tool',
      ],
    },
    {
      parent: 'project:simulation',
      names: [
        'MATLAB / Simulink',
        'SPICE / Circuit Simulation',
        'Control Systems',
        'Signal Processing',
        'Electromagnetics / RF',
        'Thermal / Mechanical',
        'Numerical Modeling',
        'AI / Synthetic Simulation',
      ],
    },
  ].flatMap((group) =>
    group.names.map((subName, idx): DefaultCategorySpec => ({
      seedKey: `${group.parent}::${subName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
      scope: 'project',
      name: subName,
      parentSeedKey: group.parent,
      internalKey: null,
      isSystemLocked: false,
      systemReason: null,
      sortOrder: (idx + 1) * 10,
    }))
  ),
  ...buildScopeDefaults('other-skills', [
    { name: 'Technical Skills', internalKey: 'technical_skills' },
    { name: 'Languages', internalKey: 'languages' },
    { name: 'Business & Entrepreneurship', internalKey: 'business' },
    { name: 'Cognitive Skills', internalKey: 'cognitive' },
    { name: 'Humanities', internalKey: 'humanities' },
    { name: 'Creative Skills', internalKey: 'creative' },
    { name: 'Interpersonal Skills', internalKey: 'interpersonal' },
    { name: 'Books', internalKey: 'books' },
  ]),
  ...buildScopeDefaults('resources', [
    { name: 'Websites', internalKey: 'websites' },
    { name: 'Courses', internalKey: 'courses' },
    { name: 'YouTube', internalKey: 'youtube' },
    { name: 'Books & Documents', internalKey: 'books_docs' },
    { name: 'Research Papers', internalKey: 'research_papers' },
    { name: 'GitHub Repositories', internalKey: 'github_repos' },
    { name: 'Online Tools', internalKey: 'online_tools' },
    { name: 'Custom Collections', internalKey: 'custom_collections' },
  ]),
  ...buildScopeDefaults('inventory', []),
  ...buildScopeDefaults('habit', [
    { name: 'Health', internalKey: 'health' },
    { name: 'Study', internalKey: 'study' },
    { name: 'Mindfulness', internalKey: 'mindfulness' },
    { name: 'Productivity', internalKey: 'productivity' },
    { name: 'Personal', internalKey: 'personal' },
  ]),
  ...buildScopeDefaults('learning', [
    { name: 'Semester', internalKey: 'semester' },
    { name: 'GATE', internalKey: 'gate' },
    { name: 'Skill', internalKey: 'skill' },
    { name: 'Book', internalKey: 'book' },
    { name: 'Project', internalKey: 'project' },
    { name: 'Revision', internalKey: 'revision' },
    { name: 'Personal', internalKey: 'personal' },
    { name: 'Other', internalKey: 'other' },
  ]),
  ...buildScopeDefaults('task', [
    { name: 'General', internalKey: 'general', color: '#64748B' },
    { name: 'Academic', internalKey: 'academic', color: '#3B82F6' },
    { name: 'GATE', internalKey: 'gate', color: '#8B5CF6' },
    { name: 'Project', internalKey: 'project', color: '#0EA5E9' },
    { name: 'Personal', internalKey: 'personal', color: '#10B981' },
    { name: 'Health', internalKey: 'health', color: '#EC4899' },
    { name: 'Financial', internalKey: 'financial', color: '#F59E0B' },
    { name: 'Errands', internalKey: 'errands', color: '#14B8A6' },
  ]),
  ...buildScopeDefaults('event', [
    { name: 'Academic', internalKey: 'academic', color: '#3B82F6' },
    { name: 'Assessment', internalKey: 'assessment', color: '#F97316' },
    { name: 'Examination', internalKey: 'examination', color: '#EF4444' },
    { name: 'GATE preparation', internalKey: 'gate_preparation', color: '#8B5CF6' },
    { name: 'Project', internalKey: 'project', color: '#0EA5E9' },
    { name: 'Meeting', internalKey: 'meeting', color: '#06B6D4' },
    { name: 'Personal', internalKey: 'personal', color: '#10B981' },
    { name: 'Financial', internalKey: 'financial', color: '#EAB308' },
    { name: 'Health', internalKey: 'health', color: '#EC4899' },
    { name: 'Holiday', internalKey: 'holiday', color: '#22C55E' },
    { name: 'Important deadline', internalKey: 'important_deadline', color: '#DC2626' },
    { name: 'Other', internalKey: 'other', color: '#64748B' },
  ]),
];
