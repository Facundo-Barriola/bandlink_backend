import { Body, Controller, Post, UseGuards, Get, Req } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDTO } from './dto/login.dto';
import { RegisterDTO } from './dto/register.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { ResetPasswordDTO } from './dto/resetPassword.dto';
import { ForgotPasswordDTO } from './dto/forgotPassword.dto';
import { RefreshTokenDTO } from './dto/refresh-token.dto';
import { VerifyEmailDTO } from './dto/verify-email.dto';
import { ResendVerificationDTO } from './dto/resend-verification.dto';
import { RateLimit, RateLimitGuard } from 'src/common/rate-limit.guard';
import { ChangePasswordDTO } from './dto/change-password.dto';

@Controller('auth')
@UseGuards(RateLimitGuard)
export class AuthController {
    constructor(private readonly authService: AuthService) { }

    // Express resuelve la IP real detrás de Caddy con 'trust proxy' (ver main.ts)
    private getIp(req: any) {
        return req.ip ?? null;
    }

    @RateLimit(10, 15)
    @Post('login')
    login(@Body() dto: LoginDTO, @Req() req: any) {
        return this.authService.login(dto, {
            userAgent: req.get?.('user-agent') ?? null,
            ip: this.getIp(req),
        });
    }

    @RateLimit(10, 60)
    @Post('register')
    register(@Body() dto: RegisterDTO) {
        return this.authService.registerUser(dto);
    }

    @RateLimit(10, 15)
    @Post('resetPassword')
    resetPassword(@Body() dto: ResetPasswordDTO) {
        return this.authService.resetPassword(dto);
    }

    @RateLimit(5, 15)
    @Post('forgotPassword')
    forgotPassword(@Body() dto: ForgotPasswordDTO) {
        return this.authService.forgotPassword(dto);
    }

    @UseGuards(JwtAuthGuard)
    @Post('change-password')
    changePassword(@Req() req: any, @Body() dto: ChangePasswordDTO) {
        return this.authService.changePassword(req.user.userId, dto);
    }

    @Post('refresh')
    refresh(@Body() dto: RefreshTokenDTO, @Req() req: any) {
        return this.authService.refreshToken(dto, {
            userAgent: req.get?.('user-agent') ?? null,
            ip: this.getIp(req),
        });
    }

    @UseGuards(JwtAuthGuard)
    @Post('logout')
    logout(@Req() req: any) {
        return this.authService.logout(req.user.userId, req.user.sessionId);
    }

    @UseGuards(JwtAuthGuard)
    @Post('logout-all')
    logoutAll(@Req() req: any) {
        return this.authService.logoutAll(req.user.userId);
    }

    @UseGuards(JwtAuthGuard)
    @Get('me')
    me(@Req() req: any) {
        return req.user;
    }

    @Post('verifyEmail')
    verifyEmail(@Body() dto: VerifyEmailDTO) {
        return this.authService.verifyEmail(dto.token);
    }
    @UseGuards(JwtAuthGuard)
    @RateLimit(5, 15)
    @Post('resend-verification')
    resendVerification(@Req() req: any) {
        return this.authService.resendVerificationEmail(req.user.userId);
    }

    // Sin sesión: quien no verificó el mail todavía no puede iniciar sesión
    @RateLimit(5, 15)
    @Post('resend-verification-email')
    resendVerificationByEmail(@Body() dto: ResendVerificationDTO) {
        return this.authService.resendVerificationByEmail(dto.email);
    }
}
