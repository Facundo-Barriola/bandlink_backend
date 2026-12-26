import { IsIn, IsOptional } from 'class-validator';

export const REPORT_STATUSES = ['pending', 'resolved', 'dismissed'] as const;

export class ListReportsDTO {
  @IsOptional()
  @IsIn(REPORT_STATUSES)
  status?: string;
}

export class ModerateReportDTO {
  @IsIn(['resolved', 'dismissed'])
  status!: string;
}
