import { IsIn } from 'class-validator';

export class UpdateBandMemberRoleDTO {
    @IsIn(['admin', 'member'])
    role!: string;
}