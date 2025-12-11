import React, { useState } from 'react';
import { RefreshCw, AlertCircle, CheckCircle } from 'lucide-react';
import { AuthModal } from './AuthModal';
import { RefreshStatus } from '../types';

interface RefreshButtonProps {
  onRefresh: () => Promise<void>;
  refreshStatus: RefreshStatus;
  disabled?: boolean;
}

export const RefreshButton: React.FC<RefreshButtonProps> = ({
  onRefresh,
  refreshStatus,
  disabled = false
}) => {
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showProgress, setShowProgress] = useState(false);

  const handleRefreshClick = () => {
    if (refreshStatus.isRefreshing) {
      // 如果正在刷新，显示提示信息
      return;
    }
    setShowAuthModal(true);
  };

  const handleAuthSuccess = async () => {
    setShowAuthModal(false);
    setShowProgress(true);
    
    try {
      await onRefresh();
    } catch (error) {
      console.error('刷新失败:', error);
    } finally {
      setShowProgress(false);
    }
  };

  const getButtonText = () => {
    if (refreshStatus.isRefreshing) {
      return '数据刷新中...';
    }
    return '地域数据刷新';
  };

  const getButtonIcon = () => {
    if (refreshStatus.isRefreshing) {
      return <RefreshCw className="h-4 w-4 animate-spin" />;
    }
    return <RefreshCw className="h-4 w-4" />;
  };

  const getStatusMessage = () => {
    if (refreshStatus.isRefreshing && refreshStatus.message) {
      return refreshStatus.message;
    }
    return null;
  };

  return (
    <>
      <div className="flex flex-col items-end space-y-2">
        <button
          onClick={handleRefreshClick}
          disabled={disabled || refreshStatus.isRefreshing}
          className={`inline-flex items-center px-6 py-3 border border-transparent text-sm font-semibold rounded-xl shadow-lg text-white focus:outline-none focus:ring-4 focus:ring-offset-2 transition-all duration-200 transform hover:scale-105 ${
            refreshStatus.isRefreshing
              ? 'bg-gradient-to-r from-gray-400 to-gray-500 cursor-not-allowed shadow-md scale-100'
              : disabled
              ? 'bg-gradient-to-r from-gray-400 to-gray-500 cursor-not-allowed shadow-md scale-100'
              : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 focus:ring-blue-500 shadow-xl'
          }`}
          title={refreshStatus.isRefreshing ? '数据刷新中，请稍后再试' : '点击进行地域数据刷新'}
        >
          {getButtonIcon()}
          <span className="ml-2">{getButtonText()}</span>
          {!refreshStatus.isRefreshing && !disabled && (
            <div className="ml-2 w-2 h-2 bg-white rounded-full opacity-75 animate-pulse"></div>
          )}
        </button>

        {/* 状态消息 */}
        {getStatusMessage() && (
          <div className="text-sm text-gray-700 bg-gradient-to-r from-blue-50 to-indigo-50 px-4 py-2 rounded-xl border border-blue-200 shadow-sm">
            <div className="flex items-center">
              <AlertCircle className="h-4 w-4 text-blue-500 mr-2" />
              <span className="font-medium">{getStatusMessage()}</span>
            </div>
          </div>
        )}

        {/* 进度信息 */}
        {refreshStatus.isRefreshing && (
          <div className="bg-white border border-gray-200 rounded-xl shadow-lg p-6 min-w-[320px]">
            <div className="flex items-center justify-between mb-4">
              <span className="text-base font-semibold text-gray-900">数据刷新进度</span>
              {refreshStatus.progress !== undefined && (
                <span className="text-sm font-medium text-blue-600 bg-blue-100 px-2 py-1 rounded-full">
                  {refreshStatus.progress}%
                </span>
              )}
            </div>

            {refreshStatus.progress !== undefined && (
              <div className="w-full bg-gray-200 rounded-full h-3 mb-4 overflow-hidden">
                <div
                  className="bg-gradient-to-r from-blue-500 to-indigo-500 h-3 rounded-full transition-all duration-500 ease-out shadow-sm"
                  style={{ width: `${refreshStatus.progress}%` }}
                ></div>
              </div>
            )}

            <div className="space-y-2 text-sm text-gray-600">
              {refreshStatus.startTime && (
                <div className="flex items-center">
                  <div className="w-2 h-2 bg-green-400 rounded-full mr-2"></div>
                  <span className="font-medium">开始时间:</span>
                  <span className="ml-1">{new Date(refreshStatus.startTime).toLocaleString()}</span>
                </div>
              )}
              {refreshStatus.estimatedEndTime && (
                <div className="flex items-center">
                  <div className="w-2 h-2 bg-orange-400 rounded-full mr-2"></div>
                  <span className="font-medium">预计完成:</span>
                  <span className="ml-1">{new Date(refreshStatus.estimatedEndTime).toLocaleString()}</span>
                </div>
              )}
              {refreshStatus.message && (
                <div className="flex items-center">
                  <div className="w-2 h-2 bg-blue-400 rounded-full mr-2"></div>
                  <span className="text-blue-700 font-medium">{refreshStatus.message}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 身份验证弹窗 */}
      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onSuccess={handleAuthSuccess}
        title="管理员身份验证"
        description="请输入管理员凭据以进行地域数据刷新操作"
      />
    </>
  );
};

// 刷新状态指示器组件
interface RefreshStatusIndicatorProps {
  refreshStatus: RefreshStatus;
  className?: string;
}

export const RefreshStatusIndicator: React.FC<RefreshStatusIndicatorProps> = ({
  refreshStatus,
  className = ''
}) => {
  if (!refreshStatus.isRefreshing) {
    return null;
  }

  return (
    <div className={`fixed top-4 right-4 z-50 ${className}`}>
      <div className="bg-white border border-gray-200 rounded-lg shadow-lg p-4 max-w-sm">
        <div className="flex items-center">
          <RefreshCw className="h-5 w-5 text-blue-500 animate-spin mr-3" />
          <div className="flex-1">
            <div className="text-sm font-medium text-gray-900">数据刷新中</div>
            {refreshStatus.message && (
              <div className="text-xs text-gray-600 mt-1">{refreshStatus.message}</div>
            )}
          </div>
        </div>
        
        {refreshStatus.progress !== undefined && (
          <div className="mt-3">
            <div className="flex justify-between text-xs text-gray-600 mb-1">
              <span>进度</span>
              <span>{refreshStatus.progress}%</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-1.5">
              <div
                className="bg-blue-600 h-1.5 rounded-full transition-all duration-300"
                style={{ width: `${refreshStatus.progress}%` }}
              ></div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// 刷新完成通知组件
interface RefreshCompleteNotificationProps {
  isVisible: boolean;
  onClose: () => void;
  success: boolean;
  message?: string;
}

export const RefreshCompleteNotification: React.FC<RefreshCompleteNotificationProps> = ({
  isVisible,
  onClose,
  success,
  message
}) => {
  React.useEffect(() => {
    if (isVisible) {
      const timer = setTimeout(() => {
        onClose();
      }, 5000); // 5秒后自动关闭

      return () => clearTimeout(timer);
    }
  }, [isVisible, onClose]);

  if (!isVisible) {
    return null;
  }

  return (
    <div className="fixed top-4 right-4 z-50">
      <div className={`bg-white border rounded-lg shadow-lg p-4 max-w-sm ${
        success ? 'border-green-200' : 'border-red-200'
      }`}>
        <div className="flex items-start">
          {success ? (
            <CheckCircle className="h-5 w-5 text-green-500 mr-3 mt-0.5" />
          ) : (
            <AlertCircle className="h-5 w-5 text-red-500 mr-3 mt-0.5" />
          )}
          <div className="flex-1">
            <div className={`text-sm font-medium ${
              success ? 'text-green-900' : 'text-red-900'
            }`}>
              {success ? '数据刷新完成' : '数据刷新失败'}
            </div>
            {message && (
              <div className={`text-xs mt-1 ${
                success ? 'text-green-700' : 'text-red-700'
              }`}>
                {message}
              </div>
            )}
          </div>
          <button
            onClick={onClose}
            className="ml-2 text-gray-400 hover:text-gray-600"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
};
