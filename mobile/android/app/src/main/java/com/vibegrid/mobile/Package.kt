package com.vibegrid.mobile

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import androidx.core.content.pm.PackageInfoCompat
import java.io.File

data class Candidate(val id: String, val code: Long, val signers: Set<String>)

object Package {
  fun problem(next: Candidate?, installed: Candidate, wanted: Long): String? =
    when {
      next == null -> "damaged"
      next.id != installed.id -> "other"
      next.code != wanted -> "damaged"
      next.code <= installed.code -> "old"
      next.signers.isNotEmpty() && next.signers.intersect(installed.signers).isEmpty() -> "signature"
      else -> null
    }

  fun check(context: Context, file: File, wanted: Long): String? {
    val packages = context.packageManager
    val flags = PackageManager.GET_SIGNING_CERTIFICATES
    return problem(
      packages.getPackageArchiveInfo(file.path, flags)?.let(::describe),
      describe(packages.getPackageInfo(context.packageName, flags)),
      wanted,
    )
  }

  private fun describe(info: PackageInfo): Candidate {
    val signing = info.signingInfo
    val certificates: Array<Signature>? =
      if (signing?.hasMultipleSigners() == true) signing.apkContentsSigners
      else signing?.signingCertificateHistory
    return Candidate(
      info.packageName,
      PackageInfoCompat.getLongVersionCode(info),
      certificates.orEmpty().map { it.toCharsString() }.toSet(),
    )
  }
}
