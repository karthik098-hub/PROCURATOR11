import { createEmptyBlocDocument, type BlocDocument, type BlocTemplateRecord } from './blocTypes';

function makeDoc(
  blocks: BlocDocument['blocks'],
  edges: BlocDocument['edges'],
  presentationOrder?: string[]
): BlocDocument {
  const doc = createEmptyBlocDocument();
  doc.blocks = blocks;
  doc.edges = edges;
  doc.presentationOrder = presentationOrder || blocks.map((b) => b.id);
  return doc;
}

/**
 * Built-in reusable study and engineering templates (Section 8).
 * Kept in code rather than seeded into user charts so a fresh workspace has zero fake user data.
 */
export const BUILTIN_BLOC_TEMPLATES: BlocTemplateRecord[] = [
  {
    id: 'builtin-feedback-control',
    name: 'Feedback Control Loop',
    description:
      'Classic negative feedback visual model: Reference → Summing junction → Controller G(s) → Plant → Output, with Sensor H(s) feedback path.',
    category: 'Control Systems',
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    document: makeDoc(
      [
        {
          id: 'ref',
          title: 'Reference R(s)',
          description: 'Desired reference setpoint signal.',
          shape: 'rounded',
          x: 60,
          y: 120,
          width: 150,
          height: 70,
          color: '#2563EB',
        },
        {
          id: 'sum',
          title: 'Σ',
          description: 'Summing junction comparing positive reference with negative feedback.',
          shape: 'sum',
          x: 270,
          y: 127,
          width: 56,
          height: 56,
          color: '#F59E0B',
          sumSigns: { left: '+', bottom: '-' },
        },
        {
          id: 'controller',
          title: 'Controller',
          description: 'Control law compensator Gc(s) driving the actuator.',
          shape: 'rectangle',
          x: 390,
          y: 120,
          width: 160,
          height: 70,
          color: '#0D9488',
          latex: 'G_c(s)',
        },
        {
          id: 'plant',
          title: 'Plant G(s)',
          description: 'Physical process dynamics being controlled.',
          shape: 'rectangle',
          x: 620,
          y: 120,
          width: 160,
          height: 70,
          color: '#7C3AED',
          latex: 'G(s)',
        },
        {
          id: 'output',
          title: 'Output Y(s)',
          description: 'Measured system response output.',
          shape: 'rounded',
          x: 850,
          y: 120,
          width: 150,
          height: 70,
          color: '#10B981',
        },
        {
          id: 'sensor',
          title: 'Sensor H(s)',
          description: 'Feedback measurement path returning output to negative summing input.',
          shape: 'rectangle',
          x: 505,
          y: 280,
          width: 160,
          height: 70,
          color: '#EC4899',
          latex: 'H(s)',
        },
      ],
      [
        { id: 'e-ref-sum', source: 'ref', target: 'sum', label: '+ R(s)', sourcePort: 'right', targetPort: 'left', route: 'straight', arrowhead: 'arrow' },
        { id: 'e-sum-ctrl', source: 'sum', target: 'controller', label: 'E(s)', sourcePort: 'right', targetPort: 'left', route: 'straight', arrowhead: 'arrow' },
        { id: 'e-ctrl-plant', source: 'controller', target: 'plant', label: 'U(s)', sourcePort: 'right', targetPort: 'left', route: 'straight', arrowhead: 'arrow' },
        { id: 'e-plant-out', source: 'plant', target: 'output', label: 'Y(s)', sourcePort: 'right', targetPort: 'left', route: 'straight', arrowhead: 'arrow' },
        { id: 'e-out-sens', source: 'output', target: 'sensor', label: 'Measured Y(s)', sourcePort: 'bottom', targetPort: 'right', route: 'orthogonal', arrowhead: 'arrow' },
        { id: 'e-sens-sum', source: 'sensor', target: 'sum', label: '− B(s) = H(s)Y(s)', sourcePort: 'left', targetPort: 'bottom', route: 'orthogonal', arrowhead: 'arrow' },
      ]
    ),
  },
  {
    id: 'builtin-comm-system',
    name: 'Communication System',
    description: 'End-to-end digital communication chain with channel noise summing junction.',
    category: 'Communications',
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    document: makeDoc(
      [
        { id: 'src', title: 'Information Source', shape: 'rounded', x: 40, y: 120, width: 160, height: 72, color: '#2563EB' },
        { id: 'enc', title: 'Source & Channel Encoder', shape: 'rectangle', x: 250, y: 120, width: 170, height: 72, color: '#0D9488' },
        { id: 'mod', title: 'Modulator', shape: 'rectangle', x: 470, y: 120, width: 150, height: 72, color: '#6366F1' },
        { id: 'ch', title: 'Channel', shape: 'rectangle', x: 670, y: 120, width: 140, height: 72, color: '#F59E0B' },
        { id: 'noise', title: 'AWGN Noise n(t)', shape: 'rounded', x: 855, y: 10, width: 150, height: 60, color: '#EF4444' },
        { id: 'chsum', title: 'Σ', shape: 'sum', x: 902, y: 128, width: 56, height: 56, color: '#F59E0B', sumSigns: { left: '+', top: '+' } },
        { id: 'demod', title: 'Demodulator', shape: 'rectangle', x: 670, y: 270, width: 150, height: 72, color: '#6366F1' },
        { id: 'dec', title: 'Decoder', shape: 'rectangle', x: 440, y: 270, width: 150, height: 72, color: '#0D9488' },
        { id: 'dst', title: 'Destination', shape: 'rounded', x: 210, y: 270, width: 150, height: 72, color: '#10B981' },
      ],
      [
        { id: 'c1', source: 'src', target: 'enc', label: 'm(t)', route: 'straight', arrowhead: 'arrow' },
        { id: 'c2', source: 'enc', target: 'mod', label: 'Bits', route: 'straight', arrowhead: 'arrow' },
        { id: 'c3', source: 'mod', target: 'ch', label: 's(t)', route: 'straight', arrowhead: 'arrow' },
        { id: 'c4', source: 'ch', target: 'chsum', label: 'h(t)*s(t)', route: 'straight', arrowhead: 'arrow' },
        { id: 'c5', source: 'noise', target: 'chsum', label: '+ n(t)', sourcePort: 'bottom', targetPort: 'top', route: 'straight', arrowhead: 'arrow' },
        { id: 'c6', source: 'chsum', target: 'demod', label: 'r(t)', route: 'orthogonal', arrowhead: 'arrow' },
        { id: 'c7', source: 'demod', target: 'dec', label: 'Symbols', route: 'straight', arrowhead: 'arrow' },
        { id: 'c8', source: 'dec', target: 'dst', label: 'm̂(t)', route: 'straight', arrowhead: 'arrow' },
      ]
    ),
  },
  {
    id: 'builtin-signal-processing',
    name: 'Signal Processing Chain',
    description: 'Analog-to-digital filtering and reconstruction pipeline.',
    category: 'Signal Processing',
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    document: makeDoc(
      [
        { id: 'in', title: 'Analog Input x(t)', shape: 'rounded', x: 40, y: 120, width: 160, height: 76, color: '#2563EB' },
        { id: 'aaf', title: 'Anti-Aliasing LPF', shape: 'rectangle', x: 250, y: 120, width: 160, height: 76, color: '#0D9488' },
        { id: 'adc', title: 'ADC Sampler', shape: 'rectangle', x: 460, y: 120, width: 150, height: 76, color: '#F59E0B' },
        { id: 'dsp', title: 'Digital Filter H(z)', shape: 'rectangle', x: 660, y: 120, width: 165, height: 76, color: '#7C3AED', latex: 'H(z)' },
        { id: 'dac', title: 'DAC & Reconstruction', shape: 'rectangle', x: 875, y: 120, width: 175, height: 76, color: '#10B981' },
      ],
      [
        { id: 's1', source: 'in', target: 'aaf', label: 'x(t)', route: 'straight', arrowhead: 'arrow' },
        { id: 's2', source: 'aaf', target: 'adc', label: 'Bandlimited', route: 'straight', arrowhead: 'arrow' },
        { id: 's3', source: 'adc', target: 'dsp', label: 'x[n]', route: 'straight', arrowhead: 'arrow' },
        { id: 's4', source: 'dsp', target: 'dac', label: 'y[n]', route: 'straight', arrowhead: 'arrow' },
      ]
    ),
  },
  {
    id: 'builtin-project-dependencies',
    name: 'Project Dependencies',
    description: 'Parallel hardware and firmware tracks converging into integration and testing.',
    category: 'Projects',
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    document: makeDoc(
      [
        { id: 'req', title: 'Requirements & Spec', shape: 'rounded', x: 40, y: 150, width: 170, height: 74, color: '#2563EB' },
        { id: 'arch', title: 'System Architecture', shape: 'rectangle', x: 270, y: 150, width: 170, height: 74, color: '#6366F1' },
        { id: 'hw', title: 'Hardware PCB & BOM', shape: 'rectangle', x: 510, y: 60, width: 175, height: 74, color: '#0D9488' },
        { id: 'fw', title: 'Firmware & Drivers', shape: 'rectangle', x: 510, y: 240, width: 175, height: 74, color: '#7C3AED' },
        { id: 'int', title: 'Integration & Bench Test', shape: 'decision', x: 750, y: 140, width: 185, height: 94, color: '#F59E0B' },
        { id: 'rel', title: 'Release Deliverable', shape: 'rounded', x: 1000, y: 150, width: 165, height: 74, color: '#10B981' },
      ],
      [
        { id: 'p1', source: 'req', target: 'arch', label: 'Approved spec', route: 'straight', arrowhead: 'arrow' },
        { id: 'p2', source: 'arch', target: 'hw', label: 'Schematics', route: 'curved', arrowhead: 'arrow' },
        { id: 'p3', source: 'arch', target: 'fw', label: 'Interfaces', route: 'curved', arrowhead: 'arrow' },
        { id: 'p4', source: 'hw', target: 'int', label: 'Board bring-up', route: 'curved', arrowhead: 'arrow' },
        { id: 'p5', source: 'fw', target: 'int', label: 'Build image', route: 'curved', arrowhead: 'arrow' },
        { id: 'p6', source: 'int', target: 'rel', label: 'Pass', route: 'straight', arrowhead: 'arrow' },
        { id: 'p7', source: 'int', target: 'arch', label: 'Design revision', route: 'curved', line: 'dashed', arrowhead: 'arrow' },
      ]
    ),
  },
  {
    id: 'builtin-mind-map',
    name: 'Concept Mind Map',
    description: 'Central topic radiating to core pillars and sub-concepts.',
    category: 'Study',
    isBuiltin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    document: makeDoc(
      [
        { id: 'core', title: 'Core Topic', shape: 'circle', x: 380, y: 210, width: 120, height: 120, color: '#2563EB' },
        { id: 'b1', title: 'Fundamentals', shape: 'rounded', x: 100, y: 80, width: 160, height: 68, color: '#0D9488' },
        { id: 'b2', title: 'Key Equations', shape: 'rounded', x: 640, y: 80, width: 160, height: 68, color: '#7C3AED' },
        { id: 'b3', title: 'Applications', shape: 'rounded', x: 100, y: 370, width: 160, height: 68, color: '#F59E0B' },
        { id: 'b4', title: 'Pitfalls & Edge Cases', shape: 'rounded', x: 640, y: 370, width: 170, height: 68, color: '#EC4899' },
      ],
      [
        { id: 'm1', source: 'core', target: 'b1', label: '', route: 'curved', arrowhead: 'arrow' },
        { id: 'm2', source: 'core', target: 'b2', label: '', route: 'curved', arrowhead: 'arrow' },
        { id: 'm3', source: 'core', target: 'b3', label: '', route: 'curved', arrowhead: 'arrow' },
        { id: 'm4', source: 'core', target: 'b4', label: '', route: 'curved', arrowhead: 'arrow' },
      ]
    ),
  },
];

export function getBuiltinBlocTemplate(id: string): BlocTemplateRecord | undefined {
  return BUILTIN_BLOC_TEMPLATES.find((t) => t.id === id);
}

