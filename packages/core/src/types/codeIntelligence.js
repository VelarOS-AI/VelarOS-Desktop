/** 与供应方无关的代码智能领域类型（`VelarOS` 自有）。 */
export const CodeIntelligenceCapabilityIds = {
    LIFECYCLE: 'lifecycle',
    STATUS: 'status',
    SEARCH: 'search',
    SYMBOLS: 'symbols',
    DEFINITION: 'definition',
    REFERENCES: 'references',
    CALLERS: 'callers',
    CALLEES: 'callees',
    IMPACT: 'impact',
    TRACE: 'trace',
    EXPLORE: 'explore',
    CONTEXT: 'context',
    FILE_GRAPH: 'file-graph',
    DEAD_CODE: 'dead-code',
    ROUTING: 'routing',
};
export const CodeGraphProviderCapabilities = [
    CodeIntelligenceCapabilityIds.LIFECYCLE,
    CodeIntelligenceCapabilityIds.STATUS,
    CodeIntelligenceCapabilityIds.SEARCH,
    CodeIntelligenceCapabilityIds.SYMBOLS,
    CodeIntelligenceCapabilityIds.DEFINITION,
    CodeIntelligenceCapabilityIds.REFERENCES,
    CodeIntelligenceCapabilityIds.CALLERS,
    CodeIntelligenceCapabilityIds.CALLEES,
    CodeIntelligenceCapabilityIds.IMPACT,
    CodeIntelligenceCapabilityIds.TRACE,
    CodeIntelligenceCapabilityIds.EXPLORE,
    CodeIntelligenceCapabilityIds.CONTEXT,
    CodeIntelligenceCapabilityIds.FILE_GRAPH,
    CodeIntelligenceCapabilityIds.DEAD_CODE,
    CodeIntelligenceCapabilityIds.ROUTING,
];
export const DefaultCodeIntelligenceConfig = {
    provider: 'codegraph',
    autoWatch: true,
    warmupOnProjectAdd: true,
    fallbackToLocalAdapters: true,
    maxContextChars: 30_000,
    maxExploreFiles: 12,
};
//# sourceMappingURL=codeIntelligence.js.map