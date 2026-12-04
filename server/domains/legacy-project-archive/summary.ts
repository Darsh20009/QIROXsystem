export type LegacyArchiveAmount = { contractAmount: number | null };

export function summarizeLegacyProjectArchive(records: LegacyArchiveAmount[]) {
  const pricedRecords = records.filter(
    (record) => typeof record.contractAmount === "number" && Number.isFinite(record.contractAmount),
  );
  return {
    recordCount: records.length,
    pricedRecordCount: pricedRecords.length,
    missingContractAmountCount: records.length - pricedRecords.length,
    contractValueTotal: pricedRecords.reduce((total, record) => total + record.contractAmount!, 0),
  };
}
