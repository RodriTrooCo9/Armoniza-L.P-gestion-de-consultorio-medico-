import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request, Response } from 'express';
import { Permission } from '../../platform/auth/permissions';
import { RequirePermissions, Roles } from '../../platform/auth/rbac.decorators';
import {
  ClinicalAttachmentDto,
  ClinicalNoteVersionsHistoryDto,
  ClinicalNoteWithCurrentVersionDto,
  CreateClinicalNoteCorrectionDto,
  CreateClinicalNoteDto,
  UploadClinicalAttachmentDto,
} from './dto/historia-clinica.dto';
import { ClinicalActor, HistoriaClinicaService } from './historia-clinica.service';

type AuthenticatedRequest = Request & { user: ClinicalActor };

function extractContext(req: AuthenticatedRequest) {
  return {
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
  };
}

/**
 * Controlador REST de historia clínica inmutable (RF-13..RF-16, CU-04).
 * Estricto RBAC: solo ODONTOLOGO y MEDICO. RECEPCION y ADMIN reciben 403 Forbidden.
 * Cero endpoints DELETE ni PUT: toda corrección genera una nueva versión append-only.
 */
@ApiTags('historia-clinica')
@ApiBearerAuth()
@Roles(Role.ODONTOLOGO, Role.MEDICO)
@Controller('historia-clinica')
export class HistoriaClinicaController {
  constructor(private readonly service: HistoriaClinicaService) {}

  @Get('paciente/:patientId')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CLINICAL_RECORD_READ)
  @ApiOperation({
    summary: 'Lista las notas clínicas del paciente con su versión vigente (lectura auditada)',
  })
  @ApiOkResponse({ type: [ClinicalNoteWithCurrentVersionDto] })
  listPatientNotes(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
  ): Promise<ClinicalNoteWithCurrentVersionDto[]> {
    return this.service.listPatientNotes(req.user, patientId, extractContext(req));
  }

  @Get('notas/:noteId/versiones')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CLINICAL_RECORD_READ)
  @ApiOperation({
    summary: 'Obtiene el historial completo de versiones de una nota clínica ordenado ascendentemente',
  })
  @ApiOkResponse({ type: ClinicalNoteVersionsHistoryDto })
  getNoteVersions(
    @Req() req: AuthenticatedRequest,
    @Param('noteId') noteId: string,
  ): Promise<ClinicalNoteVersionsHistoryDto> {
    return this.service.getNoteVersions(req.user, noteId, extractContext(req));
  }

  @Post('notas')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CLINICAL_RECORD_WRITE)
  @ApiOperation({
    summary: 'Crea una nueva nota clínica (versión 1 inmutable) validando paciente activo',
  })
  @ApiCreatedResponse({ type: ClinicalNoteWithCurrentVersionDto })
  createNote(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateClinicalNoteDto,
  ): Promise<ClinicalNoteWithCurrentVersionDto> {
    return this.service.createNote(req.user, dto, extractContext(req));
  }

  @Post('notas/:noteId/correcciones')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CLINICAL_RECORD_WRITE)
  @ApiOperation({
    summary:
      'Registra una corrección append-only (versión N+1 enlazada a la anterior) conservando intactas versiones previas',
  })
  @ApiCreatedResponse({ type: ClinicalNoteWithCurrentVersionDto })
  createCorrection(
    @Req() req: AuthenticatedRequest,
    @Param('noteId') noteId: string,
    @Body() dto: CreateClinicalNoteCorrectionDto,
  ): Promise<ClinicalNoteWithCurrentVersionDto> {
    return this.service.createCorrection(req.user, noteId, dto, extractContext(req));
  }

  @Get('paciente/:patientId/adjuntos')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CLINICAL_RECORD_READ)
  @ApiOperation({
    summary: 'Lista metadatos de los archivos adjuntos clínicos del paciente (lectura auditada)',
  })
  @ApiOkResponse({ type: [ClinicalAttachmentDto] })
  listPatientAttachments(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
  ): Promise<ClinicalAttachmentDto[]> {
    return this.service.listPatientAttachments(req.user, patientId, extractContext(req));
  }

  @Post('paciente/:patientId/adjuntos')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CLINICAL_RECORD_WRITE)
  @ApiOperation({
    summary:
      'Sube un adjunto clínico (PDF/JPEG/PNG/WEBP, máx. 10 MB) validando magic bytes y calculando SHA-256',
  })
  @ApiCreatedResponse({ type: ClinicalAttachmentDto })
  uploadAttachment(
    @Req() req: AuthenticatedRequest,
    @Param('patientId') patientId: string,
    @Body() dto: UploadClinicalAttachmentDto,
  ): Promise<ClinicalAttachmentDto> {
    return this.service.uploadAttachment(req.user, patientId, dto, extractContext(req));
  }

  @Get('adjuntos/:attachmentId/descarga')
  @Roles(Role.ODONTOLOGO, Role.MEDICO)
  @RequirePermissions(Permission.CLINICAL_RECORD_READ)
  @ApiOperation({
    summary: 'Descarga autenticada y auditada de un archivo adjunto clínico',
  })
  @ApiProduces('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  async downloadAttachment(
    @Req() req: AuthenticatedRequest,
    @Param('attachmentId') attachmentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const result = await this.service.downloadAttachment(
      req.user,
      attachmentId,
      extractContext(req),
    );

    res.setHeader('Content-Type', result.attachment.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${result.safeFilename}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(result.buffer.length));

    return new StreamableFile(result.buffer);
  }
}
