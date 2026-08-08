import { IsIn } from 'class-validator';

export class EventBandAttendanceDTO {
  @IsIn(['attending', 'declined'])
  status!: string;
}
