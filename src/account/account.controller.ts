import { Controller, Delete, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { AccountService } from './account.service';

// Mantiene la ruta histórica DELETE /auth/delete
@Controller('auth')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Delete('delete')
  @UseGuards(JwtAuthGuard)
  deleteAccount(@Req() req: Request & { user: any }) {
    return this.accountService.deleteAccount(req.user.userId);
  }
}
