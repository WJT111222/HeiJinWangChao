export const candidateStageNames = ['entities', 'variables', 'world'] as const;
type CandidateStage = typeof candidateStageNames[number];

export const workflowStages: readonly ['story', ...CandidateStage[]] = ['story', ...candidateStageNames];
