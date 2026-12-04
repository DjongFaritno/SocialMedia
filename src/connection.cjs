function connectionFailure(code, online = true) {
 if (!online || code === -106) return 'Tidak ada koneksi internet. Periksa jaringan, lalu hubungkan ulang.';
 if (code === -105) return 'Alamat layanan tidak ditemukan. Periksa jaringan atau DNS, lalu hubungkan ulang.';
 if (code === -7 || code === -118) return 'Layanan terlalu lama merespons. Coba hubungkan ulang.';
 if (code <= -200 && code >= -299) return 'Sertifikat keamanan layanan bermasalah. Periksa waktu perangkat atau jaringan Anda.';
 return 'Layanan gagal dimuat. Hubungkan ulang akun ini atau buka layanan di browser.';
}
module.exports = { connectionFailure };
