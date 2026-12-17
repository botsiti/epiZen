#import <CoreFoundation/CoreFoundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

// Generates an EXIF-oriented thumbnail using hardware-accelerated macOS ImageIO.
// Writes JPEG (quality 0.85) for opaque images and PNG when alpha is present.
// Caller must release *out_data with epizen_free_bytes(). Returns 0 on success.
int epizen_render_thumbnail(
    const char *file_path_utf8,
    uint32_t max_pixel_size,
    uint8_t **out_data,
    size_t *out_len,
    uint8_t *out_is_png
) {
    if (!file_path_utf8 || !out_data || !out_len || !out_is_png || max_pixel_size == 0) {
        return 1;
    }
    *out_data = NULL;
    *out_len = 0;
    *out_is_png = 0;

    CFURLRef url = CFURLCreateFromFileSystemRepresentation(
        kCFAllocatorDefault,
        (const UInt8 *)file_path_utf8,
        (CFIndex)strlen(file_path_utf8),
        false
    );
    if (!url) return 2;

    CGImageSourceRef source = CGImageSourceCreateWithURL(url, NULL);
    CFRelease(url);
    if (!source) return 3;

    int32_t max_size_val = (int32_t)max_pixel_size;
    CFNumberRef max_size_num = CFNumberCreate(kCFAllocatorDefault, kCFNumberSInt32Type, &max_size_val);
    if (!max_size_num) {
        CFRelease(source);
        return 4;
    }

    const void *keys[] = {
        kCGImageSourceCreateThumbnailFromImageAlways,
        kCGImageSourceThumbnailMaxPixelSize,
        kCGImageSourceCreateThumbnailWithTransform,
        kCGImageSourceShouldCacheImmediately
    };
    const void *values[] = {
        kCFBooleanTrue,
        max_size_num,
        kCFBooleanTrue,
        kCFBooleanTrue
    };
    CFDictionaryRef options = CFDictionaryCreate(
        kCFAllocatorDefault,
        keys,
        values,
        4,
        &kCFTypeDictionaryKeyCallBacks,
        &kCFTypeDictionaryValueCallBacks
    );
    CFRelease(max_size_num);
    if (!options) {
        CFRelease(source);
        return 5;
    }

    CGImageRef thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, options);
    CFRelease(options);
    CFRelease(source);
    if (!thumb) return 6;

    CGImageAlphaInfo alpha = CGImageGetAlphaInfo(thumb);
    bool has_alpha = (
        alpha != kCGImageAlphaNone &&
        alpha != kCGImageAlphaNoneSkipLast &&
        alpha != kCGImageAlphaNoneSkipFirst
    );

    CFMutableDataRef data = CFDataCreateMutable(kCFAllocatorDefault, 0);
    if (!data) {
        CGImageRelease(thumb);
        return 7;
    }

    CFStringRef uti = has_alpha ? CFSTR("public.png") : CFSTR("public.jpeg");
    CGImageDestinationRef dest = CGImageDestinationCreateWithData(data, uti, 1, NULL);
    if (!dest) {
        CFRelease(data);
        CGImageRelease(thumb);
        return 8;
    }

    CFDictionaryRef dest_opts = NULL;
    if (!has_alpha) {
        float quality = 0.85f;
        CFNumberRef qnum = CFNumberCreate(kCFAllocatorDefault, kCFNumberFloatType, &quality);
        if (qnum) {
            const void *dkeys[] = { kCGImageDestinationLossyCompressionQuality };
            const void *dvals[] = { qnum };
            dest_opts = CFDictionaryCreate(
                kCFAllocatorDefault,
                dkeys,
                dvals,
                1,
                &kCFTypeDictionaryKeyCallBacks,
                &kCFTypeDictionaryValueCallBacks
            );
            CFRelease(qnum);
        }
    }

    CGImageDestinationAddImage(dest, thumb, dest_opts);
    bool finalized = CGImageDestinationFinalize(dest);
    if (dest_opts) CFRelease(dest_opts);
    CFRelease(dest);
    CGImageRelease(thumb);

    if (!finalized) {
        CFRelease(data);
        return 9;
    }

    CFIndex length = CFDataGetLength(data);
    if (length <= 0) {
        CFRelease(data);
        return 10;
    }

    uint8_t *copy = (uint8_t *)malloc((size_t)length);
    if (!copy) {
        CFRelease(data);
        return 11;
    }
    memcpy(copy, CFDataGetBytePtr(data), (size_t)length);
    CFRelease(data);

    *out_data = copy;
    *out_len = (size_t)length;
    *out_is_png = has_alpha ? 1 : 0;
    return 0;
}

void epizen_free_bytes(uint8_t *ptr) {
    if (ptr) free(ptr);
}

// Writes a test JPEG with the specified pixel dimensions and EXIF orientation tag (1..8).
// Used by Rust unit tests to verify EXIF orientation handling end-to-end.
int epizen_write_oriented_jpeg_for_test(
    const char *file_path_utf8,
    uint32_t width,
    uint32_t height,
    int32_t orientation
) {
    if (!file_path_utf8 || width == 0 || height == 0) return 1;
    CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
    if (!cs) return 2;
    CGContextRef ctx = CGBitmapContextCreate(
        NULL,
        width,
        height,
        8,
        width * 4,
        cs,
        (CGBitmapInfo)kCGImageAlphaNoneSkipLast
    );
    CGColorSpaceRelease(cs);
    if (!ctx) return 3;

    CGContextSetRGBFillColor(ctx, 0.2, 0.45, 0.8, 1.0);
    CGContextFillRect(ctx, CGRectMake(0, 0, width, height));
    CGImageRef img = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    if (!img) return 4;

    CFURLRef url = CFURLCreateFromFileSystemRepresentation(
        kCFAllocatorDefault,
        (const UInt8 *)file_path_utf8,
        (CFIndex)strlen(file_path_utf8),
        false
    );
    if (!url) {
        CGImageRelease(img);
        return 5;
    }

    CGImageDestinationRef dest = CGImageDestinationCreateWithURL(url, CFSTR("public.jpeg"), 1, NULL);
    CFRelease(url);
    if (!dest) {
        CGImageRelease(img);
        return 6;
    }

    CFNumberRef orient_num = CFNumberCreate(kCFAllocatorDefault, kCFNumberSInt32Type, &orientation);
    const void *keys[] = { kCGImagePropertyOrientation };
    const void *vals[] = { orient_num };
    CFDictionaryRef props = CFDictionaryCreate(
        kCFAllocatorDefault,
        keys,
        vals,
        1,
        &kCFTypeDictionaryKeyCallBacks,
        &kCFTypeDictionaryValueCallBacks
    );
    CFRelease(orient_num);

    CGImageDestinationAddImage(dest, img, props);
    bool ok = CGImageDestinationFinalize(dest);
    if (props) CFRelease(props);
    CFRelease(dest);
    CGImageRelease(img);
    return ok ? 0 : 7;
}

// Queries oriented pixel dimensions of encoded image bytes using ImageIO.
int epizen_image_dimensions_for_test(
    const uint8_t *bytes,
    size_t len,
    uint32_t *out_width,
    uint32_t *out_height
) {
    if (!bytes || len == 0 || !out_width || !out_height) return 1;
    CFDataRef data = CFDataCreateWithBytesNoCopy(kCFAllocatorDefault, bytes, (CFIndex)len, kCFAllocatorNull);
    if (!data) return 2;
    CGImageSourceRef src = CGImageSourceCreateWithData(data, NULL);
    CFRelease(data);
    if (!src) return 3;
    CGImageRef img = CGImageSourceCreateImageAtIndex(src, 0, NULL);
    CFRelease(src);
    if (!img) return 4;
    *out_width = (uint32_t)CGImageGetWidth(img);
    *out_height = (uint32_t)CGImageGetHeight(img);
    CGImageRelease(img);
    return 0;
}
